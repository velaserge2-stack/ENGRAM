import { describe, expect, it } from 'vitest';
import { undoMove } from '../src/data/move';
import { fromICS, toICS } from '../src/lib/ics';
import { refsRewriter } from '../src/notes/move';
import { moveNotes } from '../src/notes/move';
import { renameNote, validateTitle } from '../src/notes/rename';
import { MemoryBackend } from '../src/vault/memory';
import { SafeVault } from '../src/vault/safe';
import { readTextOr, walk } from '../src/vault/util';

const OLD = 'notes/A/Viejo.md';
const NEW = 'notes/A/Nuevo.md';
const OTRA = 'notes/A/Otra.md';

async function setup(extra: Record<string, string> = {}) {
  const v = new SafeVault(new MemoryBackend());
  await v.write(OLD, '---\nmateria: A\nid: n7q\n---\n# Viejo\ncuerpo\n');
  await v.write(OTRA, [
    '[[Viejo]] [[Viejo|alias]] [[Viejo#ancla]] ![[Viejo]] [[viejo]] [[VIEJO.md]]',
    '[[A/Viejo]] [[notes/A/Viejo.md]] [t](notes/A/Viejo.md) [t](notes/A/Viejo.md#x) [t](notes/A/Viejo.md)',
    '`[[Viejo]]` y ``[[Viejo]]``',
    '```',
    '[[Viejo]] [[A/Viejo]]',
    '```',
    '```mapa',
    '[[Viejo]]',
    '```',
    '~~~',
    '[[Viejo]]',
    '~~~',
    'fin [[Viejo]]',
  ].join('\n'));
  await v.write('decks/D.md', 'Q:: x\nA:: y <!-- src: notes/A/Viejo.md#p3 --> ^a1\n');
  await v.write('.app/history/notes/A/Viejo.md/100.md', 'v1');
  await v.write('.app/bookmarks.json', JSON.stringify([OLD, OTRA]));
  await v.write('.app/spaces/s.json', JSON.stringify({ panels: [{ type: 'nota', arg: `${OLD}#frag` }] }));
  await v.write('calendar/estudio.ics', toICS([{ uid: 'b', start: 0, end: 3600_000, title: 'x', subject: '', note: '', rrule: '', until: '', done: [], alarmMin: null, links: ['engrama://note/n7q', 'engrama://note/Viejo', `engrama://note/${encodeURIComponent(OLD)}`] }]));
  for (const [p, t] of Object.entries(extra)) await v.write(p, t);
  return v;
}
const snap = async (v: SafeVault) => {
  const out: Record<string, string> = {};
  for (const f of await walk(v, '')) if (!f.path.startsWith('.app/journal') && !f.path.includes('.journal')) out[f.path] = await readTextOr(v, f.path, '');
  return out;
};

describe('renombrar notas', () => {
  it('1 · enlaces por título, con alias/ancla/embed, insensible a mayúsculas', async () => {
    const v = await setup();
    const r = await renameNote(v, OLD, 'Nuevo');
    expect(r).toMatchObject({ ok: true, newPath: NEW, ambiguous: 0 });
    const t = await readTextOr(v, OTRA, '');
    expect(t.split('\n')[0]).toBe('[[Nuevo]] [[Nuevo|alias]] [[Nuevo#ancla]] ![[Nuevo]] [[Nuevo]] [[Nuevo.md]]');
  });
  it('2 · formas con ruta y markdown, en notas y mazos', async () => {
    const v = await setup();
    await renameNote(v, OLD, 'Nuevo');
    expect((await readTextOr(v, OTRA, '')).split('\n')[1]).toBe('[[A/Nuevo]] [[notes/A/Nuevo.md]] [t](notes/A/Nuevo.md) [t](notes/A/Nuevo.md#x) [t](notes/A/Nuevo.md)');
    expect(await readTextOr(v, 'decks/D.md', '')).toContain('src: notes/A/Nuevo.md#p3');
    await v.write('notes/A/Con espacio.md', 'x');
    await v.write('notes/A/Z.md', '[a](notes/A/Con%20espacio.md)');
    await renameNote(v, 'notes/A/Con espacio.md', 'Sin');
    expect(await readTextOr(v, 'notes/A/Z.md', '')).toBe('[a](notes/A/Sin.md)');
  });
  it('3 · no toca fences ni código en línea', async () => {
    const v = await setup();
    await renameNote(v, OLD, 'Nuevo');
    const l = (await readTextOr(v, OTRA, '')).split('\n');
    expect(l.slice(2, 12)).toEqual(['`[[Viejo]]` y ``[[Viejo]]``', '```', '[[Viejo]] [[A/Viejo]]', '```', '```mapa', '[[Viejo]]', '```', '~~~', '[[Viejo]]', '~~~']);
    expect(l[12]).toBe('fin [[Nuevo]]');
  });
  it('4 · mover solo de carpeta no toca [[Título]]', async () => {
    const v = await setup();
    await moveNotes(v, [OLD], 'B');
    const l = (await readTextOr(v, OTRA, '')).split('\n');
    expect(l[0]).toBe('[[Viejo]] [[Viejo|alias]] [[Viejo#ancla]] ![[Viejo]] [[viejo]] [[VIEJO.md]]');
    expect(l[1]).toContain('[[B/Viejo]]');
    expect(l[4]).toBe('[[Viejo]] [[A/Viejo]]'); // fence intacto también al mover
  });
  it('5 · título duplicado: sin tocar [[Título]], sí rutas, cuenta ambiguos', async () => {
    const v = await setup({ 'notes/B/Viejo.md': 'otra' });
    const r = await renameNote(v, OLD, 'Nuevo');
    expect(r).toMatchObject({ ok: true, ambiguous: 7 });
    const l = (await readTextOr(v, OTRA, '')).split('\n');
    expect(l[0]).toBe('[[Viejo]] [[Viejo|alias]] [[Viejo#ancla]] ![[Viejo]] [[viejo]] [[VIEJO.md]]');
    expect(l[1]).toBe('[[A/Nuevo]] [[notes/A/Nuevo.md]] [t](notes/A/Nuevo.md) [t](notes/A/Nuevo.md#x) [t](notes/A/Nuevo.md)');
    expect(fromICS(await readTextOr(v, 'calendar/estudio.ics', ''))[0]!.links).toEqual(['engrama://note/n7q', 'engrama://note/Viejo', `engrama://note/${encodeURIComponent(NEW)}`]);
  });
  it('6 · solo mayúsculas: sin chocar consigo misma ni perder la nota', async () => {
    const v = await setup();
    const r = await renameNote(v, OLD, 'viejo');
    expect(r).toMatchObject({ ok: true, newPath: 'notes/A/viejo.md' });
    expect(await v.exists('notes/A/viejo.md')).toBe(true);
    expect((await v.list('notes/A')).map((e) => e.name).sort()).toEqual(['Otra.md', 'viejo.md']);
    expect((await readTextOr(v, OTRA, '')).split('\n')[0]).toBe('[[viejo]] [[viejo|alias]] [[viejo#ancla]] ![[viejo]] [[viejo]] [[viejo.md]]');
  });
  it('7 · id: y frontmatter intactos; sin id sigue sin id', async () => {
    const v = await setup({ 'notes/A/SinId.md': '---\nmateria: A\n---\ncuerpo [[Viejo]]\n' });
    const before = await readTextOr(v, OLD, '');
    await renameNote(v, OLD, 'Nuevo');
    expect(await readTextOr(v, NEW, '')).toBe(before);
    await renameNote(v, 'notes/A/SinId.md', 'Otro');
    const t = await readTextOr(v, 'notes/A/Otro.md', '');
    expect(t).toBe('---\nmateria: A\n---\ncuerpo [[Nuevo]]\n');
    expect(t).not.toContain('id:');
  });
  it('8 · calendario: clave por nombre y por ruta pasan a la ruta nueva; id intacto', async () => {
    const v = await setup();
    await renameNote(v, OLD, 'Nuevo');
    const uri = `engrama://note/${encodeURIComponent(NEW)}`;
    expect(fromICS(await readTextOr(v, 'calendar/estudio.ics', ''))[0]!.links).toEqual(['engrama://note/n7q', uri, uri]);
  });
  it('9 · lienzo y marcadores', async () => {
    const v = await setup();
    await renameNote(v, OLD, 'Nuevo');
    expect(JSON.parse(await readTextOr(v, '.app/spaces/s.json', '')).panels[0].arg).toBe(`${NEW}#frag`);
    expect(JSON.parse(await readTextOr(v, '.app/bookmarks.json', ''))).toEqual([NEW, OTRA]);
    const w = await setup();
    await moveNotes(w, [OLD], 'B'); // mover también arregla marcadores
    expect(JSON.parse(await readTextOr(w, '.app/bookmarks.json', ''))).toEqual(['notes/B/Viejo.md', OTRA]);
  });
  it('10 · src: de tarjetas con #pN', async () => {
    const v = await setup();
    await renameNote(v, OLD, 'Nuevo');
    expect(await readTextOr(v, 'decks/D.md', '')).toBe('Q:: x\nA:: y <!-- src: notes/A/Nuevo.md#p3 --> ^a1\n');
    expect(await readTextOr(v, '.app/history/notes/A/Nuevo.md/100.md', '')).toBe('v1');
  });
  it('11 · deshacer restaura byte a byte; un fallo deja el vault igual', async () => {
    const v = await setup();
    const before = await snap(v);
    const r = await renameNote(v, OLD, 'Nuevo');
    if (!r.ok) throw new Error('x');
    expect(await snap(v)).not.toEqual(before);
    await undoMove(v, r.undo);
    expect(await snap(v)).toEqual(before);

    // fallo a mitad (tras mover y reescribir en el lote): nada cambia
    class Flaky extends MemoryBackend {
      boom = false;
      override async list(p: string) {
        if (this.boom && p === 'decks') throw new Error('boom');
        return super.list(p);
      }
    }
    const mem = new Flaky();
    const w = new SafeVault(mem);
    await w.write(OLD, 'viejo');
    await w.write(OTRA, '[[Viejo]]');
    await w.write('decks/D.md', 'x');
    const base = await snap(w);
    mem.boom = true;
    expect(await renameNote(w, OLD, 'Nuevo')).toMatchObject({ ok: false, reason: 'error' });
    mem.boom = false;
    expect(await snap(w)).toEqual(base);
  });
  it('12 · choque, caracteres y notas protegidas', async () => {
    const v = await setup({ 'notes/A/Tareas.md': 't', 'notes/Tareas.md': 't', 'notes/Diario/2025-01-01.md': 'd', 'notes/Stickies/ab.md': 's' });
    expect(await renameNote(v, OLD, 'otra')).toMatchObject({ ok: false, reason: 'existe' });
    expect(await v.exists(OLD)).toBe(true);
    for (const bad of ['a[b', 'a]b', 'a|b', 'a#b', 'a^b', 'a/b', 'a\\b', 'a:b']) expect(await renameNote(v, OLD, bad)).toMatchObject({ ok: false, reason: 'caracteres' });
    expect(await renameNote(v, OLD, '   ')).toMatchObject({ ok: false, reason: 'vacio' });
    expect(await renameNote(v, OLD, 'x'.repeat(121))).toMatchObject({ ok: false, reason: 'largo' });
    expect(await renameNote(v, OLD, 'Diario')).toMatchObject({ ok: false, reason: 'reservado' });
    await v.write('notes/R.md', 'r');
    for (const t of ['Tareas', 'tareas', 'Stickies']) expect(await renameNote(v, 'notes/R.md', t)).toMatchObject({ ok: false, reason: 'no_permitido' });
    for (const p of ['notes/Tareas.md', 'notes/Diario/2025-01-01.md', 'notes/Stickies/ab.md']) expect(await renameNote(v, p, 'Nuevo')).toMatchObject({ ok: false, reason: 'no_permitido' });
    expect(await renameNote(v, OLD, 'Viejo')).toMatchObject({ ok: true, newPath: OLD, updated: 0 });
    expect(validateTitle('  Hola  mundo ')).toEqual({ ok: true, title: 'Hola mundo' });
  });
  it('13 · idempotencia: renombrar y deshacer dos veces; refsRewriter([]) identidad', async () => {
    const v = await setup();
    const before = await snap(v);
    for (let i = 0; i < 2; i++) {
      const r = await renameNote(v, OLD, 'Nuevo');
      if (!r.ok) throw new Error('x');
      await undoMove(v, r.undo);
      expect(await snap(v)).toEqual(before);
    }
    expect(refsRewriter([])('[[A]] `x`')).toBe('[[A]] `x`');
  });
});
