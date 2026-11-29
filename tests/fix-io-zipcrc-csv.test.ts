import { zipSync, strToU8 } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { parseCSV } from '../src/io/csv';
import { applyPlan, buildPlan, placeLoose } from '../src/io/import';
import { MemoryBackend } from '../src/vault/memory';
import { readEntry, readZipIndex } from '../src/io/zipindex';
import { mediaBlob } from '../src/io/zipblob';

const zipOf = (level: 0 | 6) => new Blob([zipSync({ 'a.txt': strToU8('hola mundo hola mundo') }, { level })]);
const flip = async (b: Blob, at: number) => { const u = new Uint8Array(await b.arrayBuffer()); u[at] = u[at]! ^ 0xff; return new Blob([u]); };

describe('CSV comilla sin cerrar', () => {
  it('señala la fila', () => {
    const i: { unterminated?: number } = {};
    parseCSV('p,r\n"¿Cuál?,París', i);
    expect(i.unterminated).toBe(2);
    const ok: { unterminated?: number } = {};
    parseCSV('p,r\n"a b",c', ok);
    expect(ok.unterminated).toBeUndefined();
  });
});

describe('frontmatter largo', () => {
  it('detecta deck con frontmatter > 4 KB', () => {
    const md = `---\nnota: ${'x'.repeat(5000)}\ndeck: Uno\n---\ntexto`;
    expect(placeLoose('a.md', new TextEncoder().encode(md))).toBe('decks/a.md');
  });
});

describe('lote con nombres que solo difieren por mayúsculas', () => {
  it('conserva las tres rutas y los tres contenidos', async () => {
    const f = (path: string, t: string) => ({ path, data: new TextEncoder().encode(t) });
    const plan = await buildPlan(new MemoryBackend(), [f('notes/A.md', 'AAA'), f('notes/a.md', 'aaa'), f('notes/a (2).md', 'two')]);
    const m = new Map(plan.map((p) => [p.path, new TextDecoder().decode(p.data)]));
    expect(m).toEqual(new Map([['notes/A.md', 'AAA'], ['notes/a.md', 'aaa'], ['notes/a (2).md', 'two']]));
  });
});

describe('disco que no distingue mayúsculas', () => {
  it('conserva ambos contenidos en rutas distintas', async () => {
    const m = new MemoryBackend();
    const canon = (p: unknown, files: Map<string, unknown>) => {
      if (typeof p !== 'string') return p;
      for (const k of files.keys()) if (k.toLowerCase() === p.toLowerCase()) return k;
      return p;
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const files = (m as any).files as Map<string, unknown>;
    const b = new Proxy(m, {
      get(t, k) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const v = (t as any)[k];
        if (typeof v !== 'function') return v;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (...a: any[]) => v.apply(t, a.map((x, i) => (i === 0 || k === 'move' ? canon(x, files) : x)));
      },
    });
    const f = (path: string, t: string) => ({ path, data: new TextEncoder().encode(t) });
    const plan = await buildPlan(b, [f('notes/Cardio.md', 'MAYUS'), f('notes/cardio.md', 'minus')]);
    const res = await applyPlan(b, plan, () => 'replace');
    expect(res.failed).toEqual([]);
    const got = await Promise.all((await b.list('notes')).map(async (e) => new TextDecoder().decode(await b.read(e.path))));
    expect(got.sort()).toEqual(['MAYUS', 'minus']);
  });
  it('en disco sensible no renombra A.md / a.md', async () => {
    const v = new MemoryBackend();
    const f = (path: string, t: string) => ({ path, data: new TextEncoder().encode(t) });
    const plan = await buildPlan(v, [f('notes/A.md', 'AAA'), f('notes/a.md', 'aaa'), f('notes/a (2).md', 'two')]);
    await applyPlan(v, plan, () => 'replace');
    expect(new TextDecoder().decode(await v.read('notes/A.md'))).toBe('AAA');
    expect(new TextDecoder().decode(await v.read('notes/a.md'))).toBe('aaa');
    expect(new TextDecoder().decode(await v.read('notes/a (2).md'))).toBe('two');
  });
});

describe('CRC32 y tamaño de zip', () => {
  for (const level of [0, 6] as const) {
    it(`válido pasa y alterado falla (nivel ${level})`, async () => {
      const z = zipOf(level);
      const [e] = await readZipIndex(z);
      expect(new TextDecoder().decode(await readEntry(z, e!))).toBe('hola mundo hola mundo');
      expect((await mediaBlob(z, e!, 'a.txt')).size).toBe(21);
      const bad = await flip(z, 30 + 5 + (level === 0 ? 3 : 2));
      await expect(readEntry(bad, e!)).rejects.toThrow();
      await expect(mediaBlob(bad, e!, 'a.txt')).rejects.toThrow();
    });
  }
  it('CRC de la central alterado falla; STORE con usize distinto falla', async () => {
    const z = zipOf(0);
    const [e] = await readZipIndex(z);
    await expect(readEntry(z, { ...e!, crc: e!.crc ^ 1 })).rejects.toThrow();
    await expect(readEntry(z, { ...e!, usize: e!.usize - 1 })).rejects.toThrow();
    await expect(mediaBlob(z, { ...e!, usize: e!.usize + 1 }, 'a.txt')).rejects.toThrow();
  });
  it('STORE grande: CRC por trozos sin un único arrayBuffer del total', async () => {
    const big = new Uint8Array(8 << 20).map((_, i) => (i * 31) & 255);
    const z = new Blob([zipSync({ 'b.bin': big }, { level: 0 })]);
    const [e] = await readZipIndex(z);
    const spy = vi.spyOn(Blob.prototype, 'arrayBuffer');
    const out = await mediaBlob(z, e!, 'b.bin');
    const sizes = await Promise.all(spy.mock.results.map(async (r) => (await r.value).byteLength));
    spy.mockRestore();
    expect(out.size).toBe(big.length);
    expect(Math.max(...sizes)).toBeLessThan(big.length);
    await expect(mediaBlob(z, { ...e!, crc: e!.crc ^ 1 }, 'b.bin')).rejects.toThrow();
  });
});
