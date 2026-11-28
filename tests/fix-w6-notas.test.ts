import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearFormat, moveBlock, tableOp, toggleMark } from '../src/notes/format';
import { fillTemplate, restore, snapshot, versions, readVersion } from '../src/notes/model';
import { remapSources } from '../src/notes/sources';
import { compatibleMarkdown } from '../src/notes/io';
import { findHits } from '../src/notes/search';
import { MemoryBackend } from '../src/vault/memory';
import { clearDone, parseTasks, moveTask } from '../src/tasks/parse';
import { parseSticky, reorder, serializeSticky, type Sticky } from '../src/stickies/model';
import { boundsOf, inkHeight, type InkDoc } from '../src/ink/model';
import { marksToMarkdown, emptyAnnots, emptyPage } from '../src/pdf/annots';

const enc = (s: string) => new TextEncoder().encode(s);

describe('W6 notas', () => {
  it('#29 $ del usuario no se interpreta', () => {
    const text = 'precio $$x$$ fin';
    const s = text.indexOf('$$x$$');
    const r = toggleMark({ text, s, e: s + 5 }, '**');
    expect(r.text).toBe('precio **$$x$$** fin');
    expect(fillTemplate('# {{titulo}}', 'Dólares $$')).toBe('# Dólares $$');
  });
  it('#30 moveBlock de sección no cruza niveles', () => {
    expect(moveBlock(['# A', '## A1', '# B'], 1, 1, true)).toBeNull();
    expect(moveBlock(['# A', '## A1', '## A2'], 1, -1, true)).toBeNull();
    expect(moveBlock(['# A', '## A1', '## A2'], 2, -1, true)!.blocks).toEqual(['# A', '## A2', '## A1']);
    expect(moveBlock(['# A', '# B'], 0, 1, true)!.blocks).toEqual(['# B', '# A']);
  });
  it('#149 pipe final escapado y marcas literales', () => {
    const t = '| h | i |\n|---|---|\n| x | a\\|';
    const r = tableOp({ text: t, s: t.length, e: t.length }, 'fit')!;
    expect(r.text.split('\n')[2]).toContain('a\\|');
    const text = '2**3 y **x**';
    expect(clearFormat({ text, s: 0, e: text.length }).text).toBe('2**3 y x');
    for (const [i, o] of [['palabra**negrita**', 'palabranegrita'], ['foo**', 'foo'], ['a~~b~~', 'ab']] as const) expect(clearFormat({ text: i, s: 0, e: i.length }).text).toBe(o);
  });
  it('#150 restore no se cuelga con ruta sin .md', async () => {
    const v = new MemoryBackend();
    await v.write('notes/x.txt', enc('a'));
    await v.write('.app/trash/1/notes/x.txt', enc('b'));
    expect(await restore(v, '.app/trash/1/notes/x.txt', 'notes/x.txt')).toBe('notes/x.txt (2)');
  });
  it('#31 tarjeta cuyo párrafo se borró pierde #pN', async () => {
    const v = new MemoryBackend();
    await v.write('decks/d.md', enc('Q:: a\n<!-- src: notes/n.md#p1 -->\nQ:: b\n<!-- src: notes/n.md#p2 -->\n'));
    await remapSources(v, ['decks/d.md'], 'notes/n.md', 'P0\n\nP1\n\nP2', 'P0\n\nP2');
    const out = new TextDecoder().decode(await v.read('decks/d.md'));
    expect(out).toContain('<!-- src: notes/n.md -->');
    expect(out).toContain('<!-- src: notes/n.md#p1 -->'); // P2 ahora es p1
    expect(out).not.toContain('#p2');
  });
  describe('#32 reintento diferido de snapshot', () => {
    afterEach(() => vi.useRealTimers());
    it('el último guardado dentro del margen se reintenta con el contenido actual', async () => {
      vi.useFakeTimers();
      const v = new MemoryBackend();
      await v.write('notes/a.md', enc('B'));
      expect(await snapshot(v, 'notes/a.md', 'A')).toBe(true);
      expect(await snapshot(v, 'notes/a.md', 'B')).toBe(false);
      expect(await versions(v, 'notes/a.md')).toHaveLength(1);
      await v.write('notes/a.md', enc('C'));
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 2000);
      const vs = await versions(v, 'notes/a.md');
      expect(vs).toHaveLength(2);
      expect(await readVersion(v, 'notes/a.md', vs[0]!)).toBe('C');
    });
    it('nota movida antes del disparo: no se escribe versión en la ruta vieja', async () => {
      vi.useFakeTimers();
      const v = new MemoryBackend();
      await v.write('notes/a.md', enc('B'));
      await snapshot(v, 'notes/a.md', 'A');
      await snapshot(v, 'notes/a.md', 'B');
      await v.move('notes/a.md', 'notes/b.md');
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 2000);
      expect(await versions(v, 'notes/a.md')).toHaveLength(1);
    });
  });
  it('#88 enlaces con paréntesis y HTML en colores', () => {
    expect(compatibleMarkdown('[[Dosis (mg]]', { links: true, colors: 'keep' })).toBe('[Dosis (mg](Dosis%20%28mg.md)');
    expect(compatibleMarkdown('[<img src=x onerror=1>]{.rojo}', { links: false, colors: 'html' })).not.toContain('<img');
  });
  it('#153 solapes contra el último conservado', () => {
    // «ab abc» con términos que se solapan: ningún par queda solapado
    const hits = findHits('abcdef abc', 'abcdef abc ab');
    for (let i = 1; i < hits.length; i++) expect(hits[i]!.start).toBeGreaterThanOrEqual(hits[i - 1]!.end);
  });
});

describe('W6 tareas, stickies, tinta, pdf', () => {
  it('#33 clearDone conserva subtareas pendientes', () => {
    expect(clearDone('- [x] P\n  - [ ] sub pendiente\n- [ ] Q')).toBe('- [ ] sub pendiente\n- [ ] Q');
    expect(clearDone('- [x] P\n  - [x] s\n- [ ] Q')).toBe('- [ ] Q');
  });
  it('#155 tareas dentro de código no cuentan', () => {
    expect(parseTasks('```\n- [ ] ejemplo\n```\n- [ ] real')).toHaveLength(1);
    expect(moveTask('- [ ] A\n- [x] B\n- [ ] C', 0, 2)).toBe('- [x] B\n- [ ] C\n- [ ] A');
  });
  const mk = (n: number): Sticky[] => Array.from({ length: n }, (_, i) => ({ path: `s${i + 1}`, body: '', order: i + 1, color: null, pinned: false, archived: false, rest: {} }));
  it('#34 reorder sobre la lista completa no deja saltar a las ocultas', () => {
    const ch = reorder(mk(60), 0, 5);
    const ord = new Map(ch.map((s) => [s.path, s.order]));
    expect(ord.get('s1')).toBe(60);
    expect(ord.get('s6')).toBe(50);
    expect(ord.get('s51')).toBeGreaterThan(ord.get('s6')!);
  });
  it('#154 CRLF no añade líneas en blanco', () => {
    const raw = '---\r\nsticky: true\r\norden: 10\r\n---\r\n\r\nhola\r\n';
    let s = parseSticky('notes/Stickies/a.md', raw);
    const a = serializeSticky(s);
    s = parseSticky('notes/Stickies/a.md', a);
    expect(serializeSticky(s)).toBe(a);
    expect(s.body).toBe('hola\r\n');
  });
  it('#156 trazos enormes sin RangeError', () => {
    const pts = Array.from({ length: 300000 }, (_, i) => [i / 1e6, i / 1e5, 0.5] as [number, number, number]);
    const doc = { strokes: [{ id: 'a', pts }] } as unknown as InkDoc;
    expect(inkHeight(doc)).toBeCloseTo(2.99999);
    expect(boundsOf(pts)[3]).toBeCloseTo(2.99999);
  });
  it('#158 cita con saltos de línea', () => {
    const a = emptyAnnots();
    const p = emptyPage();
    p.marks.push({ id: 'm', kind: 'highlight', color: 'y', rects: [], text: 'línea 1\nlínea 2', ts: 0 });
    a.pages['1'] = p;
    expect(marksToMarkdown('T', 'x.pdf', a, () => '#')).toContain('> línea 1\n> línea 2');
  });
});
