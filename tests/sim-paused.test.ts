import { describe, expect, it } from 'vitest';
import { CURRENT, discardPaused, listPaused, pauseCurrent, PAUSED, resumePaused } from '../src/sim/paused';
import { MemoryBackend } from '../src/vault/memory';
import { SafeVault } from '../src/vault/safe';
import { readTextOr } from '../src/vault/util';

const run = (id: string, extra: object = {}) => JSON.stringify({ id, title: `Examen ${id}`, startedAt: Number.parseInt(id, 36) || 0, answers: { a: 1 }, qs: [1, 2, 3], ...extra });
const vault = async (files: Record<string, string> = {}) => {
  const v = new SafeVault(new MemoryBackend());
  for (const [p, t] of Object.entries(files)) await v.write(p, t);
  return v;
};

describe('simulacros en espera', () => {
  it('pausar pasa el activo a la carpeta de espera sin perder nada', async () => {
    const v = await vault({ [CURRENT]: run('a1') });
    const p = await pauseCurrent(v);
    expect(p?.id).toBe('a1');
    expect(await v.exists(CURRENT)).toBe(false);
    expect(await readTextOr(v, `${PAUSED}/a1.json`, '')).toBe(run('a1'));
  });

  it('sin activo, o con uno ya terminado, no pausa nada', async () => {
    const v = await vault();
    expect(await pauseCurrent(v)).toBeNull();
    const w = await vault({ [CURRENT]: run('b1', { finishedAt: 5 }) });
    expect(await pauseCurrent(w)).toBeNull();
    expect(await w.exists(CURRENT)).toBe(true); // lo terminado no se mueve
    expect(await listPaused(w)).toEqual([]);
  });

  it('empezar varios seguidos deja todos en espera, el más reciente primero', async () => {
    const v = await vault({ [CURRENT]: run('1') });
    await pauseCurrent(v);
    await v.write(CURRENT, run('3'));
    await pauseCurrent(v);
    await v.write(CURRENT, run('2'));
    await pauseCurrent(v);
    expect((await listPaused(v)).map((x) => x.run.id)).toEqual(['3', '2', '1']);
  });

  it('continuar uno en espera: pasa a activo y el activo anterior queda en espera (nada se pierde)', async () => {
    const v = await vault({ [CURRENT]: run('1') });
    await pauseCurrent(v);
    await v.write(CURRENT, run('2'));
    const [first] = await listPaused(v);
    const r = await resumePaused(v, first!.path);
    expect(r?.id).toBe('1');
    expect((JSON.parse(await readTextOr(v, CURRENT, 'null')) as { id: string }).id).toBe('1');
    expect((await listPaused(v)).map((x) => x.run.id)).toEqual(['2']);
    expect(await v.exists(first!.path)).toBe(false);
  });

  it('continuar con el activo ya terminado no lo manda a espera', async () => {
    const v = await vault({ [CURRENT]: run('9', { finishedAt: 1 }), [`${PAUSED}/1.json`]: run('1') });
    await resumePaused(v, `${PAUSED}/1.json`);
    expect(await listPaused(v)).toEqual([]);
    expect((JSON.parse(await readTextOr(v, CURRENT, 'null')) as { id: string }).id).toBe('1');
  });

  it('copia sobrante tras un corte (mismo id que el activo): no se lista y continuar la limpia', async () => {
    const v = await vault({ [CURRENT]: run('5'), [`${PAUSED}/5.json`]: run('5', { answers: {} }) });
    expect(await listPaused(v, '5')).toEqual([]);
    await resumePaused(v, `${PAUSED}/5.json`);
    expect(await v.exists(`${PAUSED}/5.json`)).toBe(false);
    expect(await readTextOr(v, CURRENT, '')).toBe(run('5')); // el activo (más nuevo) no se pisa
  });

  it('archivos dañados, sin id o terminados no se listan ni rompen', async () => {
    const v = await vault({ [`${PAUSED}/x.json`]: '{no json', [`${PAUSED}/y.json`]: '{"title":"sin id"}', [`${PAUSED}/z.json`]: run('z', { finishedAt: 3 }), [`${PAUSED}/ok.json`]: run('ok') });
    expect((await listPaused(v)).map((x) => x.run.id)).toEqual(['ok']);
    expect(await resumePaused(v, `${PAUSED}/x.json`)).toBeNull();
    expect(await v.exists(CURRENT)).toBe(false);
  });

  it('descartar quita solo el de espera y nunca algo fuera de la carpeta', async () => {
    const v = await vault({ [CURRENT]: run('c'), [`${PAUSED}/1.json`]: run('1'), 'notes/a.md': 'x' });
    await discardPaused(v, `${PAUSED}/1.json`);
    await discardPaused(v, CURRENT);
    await discardPaused(v, 'notes/a.md');
    expect(await listPaused(v)).toEqual([]);
    expect(await v.exists(CURRENT)).toBe(true);
    expect(await v.exists('notes/a.md')).toBe(true);
  });

  it('un id con caracteres raros no escapa de la carpeta', async () => {
    const v = await vault({ [CURRENT]: run('../../x') });
    await pauseCurrent(v);
    expect((await listPaused(v)).length).toBe(1);
    expect(await v.exists('x.json')).toBe(false);
  });
});
