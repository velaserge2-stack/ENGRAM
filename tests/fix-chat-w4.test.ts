import { describe, expect, it } from 'vitest';
import { cutAviso, diffLines, hasCut } from '../src/chat/diff';
import { named } from '../src/chat/delete';
import { record } from '../src/chat/usage';
import type { Proposal } from '../src/chat/proposal';
import { applySetting, buildSettings } from '../src/chat/tools-app';
import { tracked } from '../src/chat/undo';
import { writeAct } from '../src/chat/actions';
import { capped } from '../src/chat/tools';
import { noteStore } from '../src/notes/store';
import { TASKS_PATH } from '../src/tasks/parse';
import { defaultSettings, mergeSettings, type Settings } from '../src/lib/settings';
import { MemoryBackend } from '../src/vault/memory';
import { readTextOr } from '../src/vault/util';

const LISTS = { addons: ['tasks'], builtins: ['bruma'], fondos: [] };
const mkApp = (s: Settings) => { const a = { settings: s, update: (p: Partial<Settings>) => { a.settings = mergeSettings({ ...a.settings, ...p }); } }; return a; };

describe('chat w4', () => {
  it('avisa cuando el diff pasa de 40 líneas', () => {
    const items = diffLines('a', Array.from({ length: 100 }, (_, i) => `l${i}`).join('\n'));
    expect(hasCut(items) || cutAviso(items)).toBeTruthy();
    expect(cutAviso(items)).toBe('asist2.aviso_diff_largo');
  });
  it('named exige palabra completa', () => {
    const p = { tipo: 'borrar', destino: 'decks/Bio.md', resumen: 'Bio' } as unknown as Proposal;
    expect(named('borra mi mazo de biología', p)).toBe(false);
    expect(named('borra el mazo Bio', p)).toBe(true);
  });
  it('record suma las peticiones del turno', () => {
    const u = record({ v: 1, perKey: {} } as never, 'k', 10, 1000, undefined, 4);
    expect(u.perKey.k!.req).toBe(4);
  });
});

describe('chat w4 · ajustes y deshacer', () => {
  it('ajuste repetido en una propuesta: deshacer devuelve el 25 original', () => {
    const a = mkApp(defaultSettings());
    const p = buildSettings(a.settings, LISTS, [{ ruta: 'pomo.work', valor: 40 }, { ruta: 'pomo.work', valor: 45 }]) as Proposal;
    const acc = applySetting(a, LISTS, p);
    expect(a.settings.pomo.work).toBe(45);
    expect(acc.ajustes!.map((x) => x.antes)).toEqual([25, 40]);
    applySetting(a, LISTS, acc, true);
    expect(a.settings.pomo.work).toBe(25);
  });
  it('deshacer con el ajuste cambiado después lanza changed y no toca nada', () => {
    const a = mkApp(defaultSettings());
    const p = buildSettings(a.settings, LISTS, [{ ruta: 'pomo.work', valor: 40 }]) as Proposal;
    const acc = applySetting(a, LISTS, p);
    a.update({ pomo: { ...a.settings.pomo, work: 50 } });
    expect(() => applySetting(a, LISTS, acc, true)).toThrow('changed');
    expect(a.settings.pomo.work).toBe(50);
  });
});

describe('chat w4 · tracked', () => {
  it('si fn lanza, deshace lo escrito y relanza', async () => {
    const v = new MemoryBackend();
    await v.write('a.md', 'viejo');
    await expect(tracked(v, async (w) => { await w('a.md', 'nuevo'); throw new Error('boom'); })).rejects.toThrow('boom');
    expect(await readTextOr(v, 'a.md', '')).toBe('viejo');
  });
  it('si el rollback también falla, el error es «rollback:» con las rutas', async () => {
    const v = new MemoryBackend();
    await expect(tracked(v, async (w) => { await w('a.md', 'x'); await v.write('a.md', 'otro'); throw new Error('boom'); })).rejects.toThrow(/^rollback: a\.md/);
  });
});

describe('chat w4 · tarea y capped', () => {
  it('writeAct de tarea: si se teclea en el mosaico durante la escritura lanza changed y tracked deja Tareas.md como estaba', async () => {
    const v = new MemoryBackend();
    await v.write(TASKS_PATH, '- [ ] vieja\n');
    await noteStore.load(v, TASKS_PATH);
    await expect(tracked(v, (w) => writeAct(v, 'x', { k: 'tarea', op: { op: 'add', text: 'nueva', due: null } }, '', async (p, t) => { await w(p, t); noteStore.set(v, TASKS_PATH, 'tecleado'); })))
      .rejects.toThrow('changed');
    expect(await readTextOr(v, TASKS_PATH, '')).toBe('- [ ] vieja\n');
    await noteStore.forget(TASKS_PATH);
  });
  it('capped encola llamadas en paralelo: no se mezclan', async () => {
    const log: string[] = [];
    const ctx = { vault: new MemoryBackend(), col: null, today: '2026-01-01', sources: [] };
    const used = { n: 0 };
    const f = capped(async (n: number) => { log.push('ini' + n); await new Promise((r) => setTimeout(r, 5)); log.push('fin' + n); return { n }; }, used, ctx);
    await Promise.all([f(1), f(2)]);
    expect(log).toEqual(['ini1', 'fin1', 'ini2', 'fin2']);
    expect(used.n).toBeGreaterThan(0);
  });
});
