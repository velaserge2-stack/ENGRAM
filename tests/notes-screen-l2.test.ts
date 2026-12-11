import { describe, expect, it } from 'vitest';
import { exclusive, insertImageBlock, sameViewProps, toggleBookmark, trashNotes } from '../src/screens/notes';
import { noteStore } from '../src/notes/store';
import { MemoryBackend } from '../src/vault/memory';
import { SafeVault } from '../src/vault/safe';
import { readText } from '../src/vault/util';

describe('L2 notas: guardias y carreras de la pantalla', () => {
  it('B-notes-1: dos toques seguidos ejecutan la acción una sola vez', async () => {
    const busy = { current: false };
    let n = 0;
    const act = () => exclusive(busy, async () => { await Promise.resolve(); n++; });
    await Promise.all([act(), act()]);
    expect(n).toBe(1);
    await act(); // liberada: un toque posterior sí cuenta
    expect(n).toBe(2);
  });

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
