// @vitest-environment jsdom
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergeSettings } from '../src/lib/settings';
import { Spaces } from '../src/screens/spaces';
import { Ctx } from '../src/state';
import { MemoryBackend } from '../src/vault/memory';

let host: HTMLDivElement | null = null;
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

async function setupSpace() {
  const vault = new MemoryBackend();
  const s1 = { id: 's1', name: 'Uno', emoji: '📚', mode: 'tiles', panels: [], sizes: [], view: { x: 0, y: 0, k: 1 } };
  await vault.write('.app/spaces/s1.json', JSON.stringify(s1));

  const writes: { path: string; body: string }[] = [];
  const origWrite = vault.write.bind(vault);
  vault.write = async (path: string, data: string | Uint8Array) => {
    writes.push({ path, body: typeof data === 'string' ? data : new TextDecoder().decode(data) });
    return origWrite(path, data);
  };

  host = document.createElement('div');
  document.body.appendChild(host);
  const app = {
    vault,
    version: 0,
    notesVersion: 0,
    changed: vi.fn(),
    settings: mergeSettings({}),
    pomo: { state: { running: false, phase: 'work', remaining: 1500000, endAt: 0, label: '' }, now: 0 },
    inboxCount: 0,
  } as never;

  render(h(Ctx.Provider, { value: app }, h(Spaces, { route: ['s1'] })), host);

  const canvasBtn = await vi.waitFor(() => {
    const btn = host!.querySelector<HTMLButtonElement>('.seg button[aria-pressed="false"]');
    expect(btn).toBeTruthy();
    return btn!;
  });
  writes.length = 0;

  await act(async () => {
    canvasBtn.click();
  });
  expect(writes).toHaveLength(0);
  return { writes };
}

describe('Spaces flush pendiente', () => {
  it('desmontar con guardado debounced pendiente escribe en el vault', async () => {
    const { writes } = await setupSpace();
    await act(async () => {
      render(null, host!);
    });
    expect(writes).toHaveLength(1);
    expect(writes[0]!.path).toBe('.app/spaces/s1.json');
    expect(JSON.parse(writes[0]!.body).mode).toBe('canvas');
  });

  it('evento pagehide con guardado debounced pendiente escribe en el vault', async () => {
    const { writes } = await setupSpace();
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(writes).toHaveLength(1);
    expect(writes[0]!.path).toBe('.app/spaces/s1.json');
    expect(JSON.parse(writes[0]!.body).mode).toBe('canvas');
  });
});
