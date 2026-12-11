// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { PromptSheet, insertImageBlock, sameViewProps, toggleBookmark, trashNotes } from '../src/screens/notes';
import { h, render } from 'preact';
import type { AppCtx } from '../src/state';
import { Ctx } from '../src/state';
import { t as tr } from '../src/i18n';
import { noteStore } from '../src/notes/store';
import { MemoryBackend } from '../src/vault/memory';
import { SafeVault } from '../src/vault/safe';
import { readText } from '../src/vault/util';

const tick = (n = 10) => new Promise((r) => setTimeout(r, n));

describe('B-notes-1: PromptSheet', () => {
  it('doble toque en «Aceptar» añade la tarjeta una vez; otra tarjeta sigue pudiendo aceptarse', async () => {
    const vault = new SafeVault(new MemoryBackend());
    await vault.write('decks/a.md', '# A\n');
    const toast = () => {};
    const app = { vault, col: { decks: [{ path: 'decks/a.md', full: 'a', origen: undefined }], byCid: new Map(), log: [] }, toast, changed: () => {} } as unknown as AppCtx;
    const host = document.createElement('div');
    document.body.append(host);
    render(h(Ctx.Provider, { value: app }, h(PromptSheet, { path: 'notes/n.md', title: 'N', body: 'x', onClose: () => {} })), host);
    const ta = document.querySelector('textarea[placeholder^="Q::"]') as HTMLTextAreaElement;
    ta.value = 'Q:: uno\nA:: dos\n\nQ:: tres\nA:: cuatro';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const validar = [...document.querySelectorAll('button')].find((b) => b.textContent === tr('notes.validar_y_revisar')) as HTMLButtonElement;
    validar.click();
    await tick();
    const ok = () => [...document.querySelectorAll('button.small.primary')] as HTMLButtonElement[];
    expect(ok()).toHaveLength(2);
    const first = ok()[0]!;
    first.click(); first.click(); // doble toque en la misma
    ok()[1]!.click(); // otra tarjeta, mientras la primera guarda
    await tick(40);
    const cards = (await readText(vault, 'decks/a.md')).match(/^Q::/gm) ?? [];
    expect(cards).toHaveLength(2); // una por tarjeta: sin duplicado, y la segunda no se perdió
    expect(ok().map((b) => b.textContent)).toEqual([tr('notes.aceptada'), tr('notes.aceptada')]);
  });
});

describe('L2 notas: guardias y carreras de la pantalla', () => {
  it('B-notes-2: borrar varias notas no resucita lo pendiente en la ruta vieja', async () => {
    const v = new SafeVault(new MemoryBackend());
    await v.write('notes/a.md', 'a');
    await noteStore.load(v, 'notes/a.md');
    noteStore.set(v, 'notes/a.md', 'a editada'); // guardado pendiente
    await trashNotes(v, ['notes/a.md']);
    expect(await v.exists('notes/a.md')).toBe(false);
  });

  it('B-notes-3: la imagen se inserta sobre el texto vigente, sin perder lo tecleado durante el guardado', () => {
    const cur = 'uno\n\ndos\n\ntecleado después';
    const r = insertImageBlock(cur, 0, 'f.png');
    expect(r.body).toBe('uno\n\n![[f.png]]\n\ndos\n\ntecleado después');
    expect(r.block).toBe(1);
  });

  it('B-notes-4: dos marcas seguidas se acumulan aunque el estado en pantalla sea viejo', async () => {
    const v = new SafeVault(new MemoryBackend());
    await toggleBookmark(v, 'notes/a.md', false);
    await toggleBookmark(v, 'notes/b.md', false);
    expect(JSON.parse(await readText(v, '.app/bookmarks.json'))).toEqual(['notes/a.md', 'notes/b.md']);
    await toggleBookmark(v, 'notes/a.md', true);
    expect(JSON.parse(await readText(v, '.app/bookmarks.json'))).toEqual(['notes/b.md']);
  });

  it('B-notes-4: marcas simultáneas se serializan y un archivo con forma inesperada no rompe', async () => {
    const v = new SafeVault(new MemoryBackend());
    await v.write('.app/bookmarks.json', '{"x":1}');
    await Promise.all([toggleBookmark(v, 'notes/a.md', false), toggleBookmark(v, 'notes/b.md', false)]);
    expect(JSON.parse(await readText(v, '.app/bookmarks.json'))).toEqual(['notes/a.md', 'notes/b.md']);
  });

  it('B-notes-10: ViewBlock no se repinta si diagram/embed son iguales por valor', () => {
    const base = { html: '<p>x</p>', i: 1, onEdit: () => {}, onAlto: () => {}, origen: 'propio' as const, mermaid: null };
    const d = () => ({ kind: 'mapa' as const, src: 's' });
    expect(sameViewProps({ ...base, diagram: d() }, { ...base, diagram: d() })).toBe(true);
    expect(sameViewProps({ ...base, diagram: d() }, { ...base, diagram: { ...d(), src: 't' } })).toBe(false);
    expect(sameViewProps({ ...base, diagram: null }, { ...base, diagram: d() })).toBe(false);
    expect(sameViewProps({ ...base, embed: { state: 'missing', name: 'x' } }, { ...base, embed: { state: 'missing', name: 'x' } })).toBe(true);
    expect(sameViewProps({ ...base }, { ...base, html: '<p>y</p>' })).toBe(false);
  });
});
