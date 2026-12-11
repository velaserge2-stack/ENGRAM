import { describe, expect, it } from 'vitest';
import { loadCollection, ARCHIVE } from '../src/data/collection';
import { moveCards } from '../src/data/move';
import { appendCard, createDeck, setDeckMeta } from '../src/data/ops';
import { DEFAULT_PARAMS } from '../src/srs/engine';
import { MemoryBackend } from '../src/vault/memory';
import { SafeVault } from '../src/vault/safe';
import { readText } from '../src/vault/util';

const NOW = Date.UTC(2026, 10, 12, 12);

describe('L1 · bóveda y datos', () => {
  it('B-vault-1: dos appendCard simultáneos en un mazo cerrado no pierden tarjetas', async () => {
    const v = new MemoryBackend();
    await v.write('decks/A.md', '---\ndeck: A\n---\nQ:: uno\nA:: dos ^aaa11\n');
    const [a, b] = await Promise.all([appendCard(v, 'decks/A.md', 'Q:: x\nA:: y', null), appendCard(v, 'decks/A.md', 'Q:: z\nA:: w', null)]);
    const t = await readText(v, 'decks/A.md');
    expect(t).toContain('Q:: x');
    expect(t).toContain('Q:: z');
    expect(a).not.toBe(b);
  });
  it('B-vault-1: appendCard y setDeckMeta simultáneos conservan ambos cambios', async () => {
    const v = new MemoryBackend();
    await v.write('decks/A.md', '---\ndeck: A\n---\nQ:: uno\nA:: dos ^aaa11\n');
    await Promise.all([appendCard(v, 'decks/A.md', 'Q:: x\nA:: y', null), setDeckMeta(v, 'decks/A.md', { color: 'rojo' })]);
    const t = await readText(v, 'decks/A.md');
    expect(t).toContain('Q:: x');
    expect(t).toContain('color: rojo');
  });
  it('B-vault-2: dos createDeck con el mismo nombre dan dos archivos distintos', async () => {
    const v = new MemoryBackend();
    const [a, b] = await Promise.all([createDeck(v, 'Nuevo'), createDeck(v, 'Nuevo')]);
    expect(a).not.toBe(b);
  });
  it.each(['null', '5', '"x"', '[1]'])('B-vault-5: archive.json = %s no rompe loadCollection', async (raw) => {
    const v = new MemoryBackend();
    await v.write('decks/A.md', 'Q:: x\nA:: y ^aaa11\n');
    await v.write(ARCHIVE, raw);
    await expect(loadCollection(v, DEFAULT_PARAMS, NOW)).resolves.toBeTruthy();
  });
  it('B-vault-3: mover 1500 tarjetas es correcto y lineal', async () => {
    const v = new SafeVault(new MemoryBackend());
    const n = 1500;
    const src = '---\ndeck: S\n---\n' + Array.from({ length: n }, (_, i) => `Q:: p${i}\nA:: r${i} ^c${String(i).padStart(4, '0')}`).join('\n\n') + '\n';
    await v.write('decks/S.md', src);
    await v.write('decks/D.md', '---\ndeck: D\n---\nQ:: d\nA:: d ^ddd11\n');
    const col = await loadCollection(v, DEFAULT_PARAMS, NOW);
    const ids = col.decks.find((d) => d.name === 'S')!.notes.map((x) => x.id);
    const t0 = performance.now();
    const r = await moveCards(v, col, ids, col.decks.find((d) => d.name === 'D')!);
    const ms = performance.now() - t0;
    expect(r.moved).toBe(n);
    const after = await loadCollection(v, DEFAULT_PARAMS, NOW);
    expect(after.decks.find((d) => d.name === 'D')!.notes).toHaveLength(n + 1);
    expect(after.decks.find((d) => d.name === 'S')!.notes).toHaveLength(0);
    // orden y contenido conservados
    expect(after.decks.find((d) => d.name === 'D')!.notes.slice(1).map((x) => x.id)).toEqual(ids);
    console.log('moveCards 1500 ms', Math.round(ms));
  });
});

describe('B-vault-3 · removeBlocks equivale a quitar uno a uno', () => {
  it('mismo texto en subconjuntos, con CRLF y un ID repetido', async () => {
    const { removeBlock, removeBlocks } = await import('../src/data/move');
    const mk = (nl: string) => ['---', 'deck: S', '---', ...Array.from({ length: 12 }, (_, i) => `Q:: p${i}${nl === '\n' && i % 4 === 3 ? '\n\n' : ''}\nA:: r${i} ^c${String(i).padStart(3, '0')}\n`)].join(nl).replace(/\r?\n/g, nl);
    for (const nl of ['\n', '\r\n']) {
      const text = mk(nl);
      for (const mask of [0b101010101010, 0b111111111111, 0b000000000001, 0b100000000000, 0b011001100110]) {
        const ids = Array.from({ length: 12 }, (_, i) => `c${String(i).padStart(3, '0')}`).filter((_, i) => mask & (1 << i));
        expect(removeBlocks(text, ids)).toBe(ids.reduce(removeBlock, text));
      }
    }
    const dup = 'Q:: a\nA:: b ^dup01\n\nQ:: c\nA:: d ^dup01\n';
    expect(removeBlocks(dup, ['dup01'])).toBe(removeBlock(dup, 'dup01'));
    expect(removeBlocks(dup, ['dup01'])).toContain('Q:: c');
  });
});
