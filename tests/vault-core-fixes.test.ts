// Auditoría L9: B-vault-4 (list en tandas), B-vault-6 (URIError → invalid-path).
import { describe, expect, it } from 'vitest';
import { HandleFS } from '../src/vault/handle-fs';
import { normalizePath } from '../src/vault/paths';
import { VaultError } from '../src/vault/types';

describe('B-vault-6 · surrogates sueltos', () => {
  it('lanza VaultError invalid-path, no URIError', () => {
    for (const p of ['a/\ud800', '\udc00x', 'ok/b\ud83d.md']) {
      let err: unknown;
      try { normalizePath(p); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(VaultError);
      expect((err as VaultError).code).toBe('invalid-path');
    }
  });
  it('rutas con emoji válido siguen pasando', () => {
    expect(normalizePath('notas/\u{1F600}.md')).toBe('notas/\u{1F600}.md');
  });
});

describe('B-vault-4 · list() con getFile en tandas', () => {
  it('mismo orden y contenido, concurrencia acotada y mayor a 1', async () => {
    let live = 0, peak = 0, calls = 0;
    const N = 100;
    const children = new Map<string, unknown>();
    for (let i = 0; i < N; i++) {
      children.set(`f${i}`, {
        kind: 'file',
        async getFile() {
          calls++; live++; peak = Math.max(peak, live);
          await new Promise((r) => setTimeout(r, 1));
          live--;
          return new File(['x'.repeat(i)], `f${i}`, { lastModified: i });
        },
      });
    }
    children.set('sub', { kind: 'directory' });
    const root = { kind: 'directory', async *entries() { yield* children.entries(); } };
    let ticks = 0;
    const out = await new HandleFS(root as unknown as FileSystemDirectoryHandle, async () => {}).list('', () => { ticks++; });
    expect(out.map((e) => e.name)).toEqual([...children.keys()]);
    expect(out[7]).toMatchObject({ path: 'f7', kind: 'file', size: 7, mtime: 7 });
    expect(out[N]).toMatchObject({ kind: 'dir', size: 0 });
    expect(calls).toBe(N);
    expect(ticks).toBe(N + 1);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(32);
  });
});
