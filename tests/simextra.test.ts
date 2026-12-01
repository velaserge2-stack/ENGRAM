// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReviewSheet } from '../src/screens/simextra';
import { parseBankMarkdown } from '../src/sim/parse';
import { savePending, loadPending, toPending } from '../src/sim/review';
import { Ctx } from '../src/state';
import { MemoryBackend } from '../src/vault/memory';
import { readTextOr } from '../src/vault/util';

let host: HTMLDivElement | null = null;
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const RAW = `1. ¿Cuál es la capital de Francia?
A) Madrid
B) París
C) Roma
Respuesta: B
Explicación: París es la capital de Francia.
Tema: Geografía

2. ¿Cuál es el símbolo del oxígeno?
A) O
B) H
C) N
Respuesta: A
Explicación: O representa al oxígeno en la tabla periódica.
Tema: Química`;

describe('ReviewSheet doble clic', () => {
  it('doble clic síncrono en Aceptar escribe y añade una sola pregunta', async () => {
    const vault = new MemoryBackend();
    await vault.write('exams/bio.md', '---\nname: Bio\n---\n');
    const pending = toPending(RAW, []);
    expect(pending).toHaveLength(2);
    await savePending(vault, 'exams/bio.md', pending);

    const writes: string[] = [];
    const origWrite = vault.write.bind(vault);
    vault.write = async (path: string, data: string | Uint8Array) => {
      writes.push(path);
      return origWrite(path, data);
    };

    host = document.createElement('div');
    document.body.appendChild(host);
    const changed = vi.fn();
    const app = { vault, changed, toast: vi.fn() } as never;
    const bank = { path: 'exams/bio.md', bank: { name: 'Bio', minutes: 60, shuffle: true, questions: [] } };

    render(h(Ctx.Provider, { value: app }, h(ReviewSheet, { b: bank, onClose: vi.fn() })), host);

    const checks = await vi.waitFor(() => {
      const list = [...document.body.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
      expect(list).toHaveLength(3);
      return list;
    });

    for (const c of checks) await act(async () => { c.click(); });

    const acceptBtn = document.body.querySelector<HTMLButtonElement>('button.btn.primary')!;
    expect(acceptBtn.disabled).toBe(false);

    await act(async () => {
      acceptBtn.click();
      acceptBtn.click();
    });

    await vi.waitFor(() => {
      expect(writes.filter((p) => p === 'exams/bio.md')).toHaveLength(1);
      expect(changed).toHaveBeenCalledTimes(1);
    });
    const saved = parseBankMarkdown(await readTextOr(vault, 'exams/bio.md', ''), 'Bio');
    expect(saved.questions).toHaveLength(1);
    expect(await loadPending(vault, 'exams/bio.md')).toHaveLength(1);
  });
});
