// @vitest-environment jsdom
// Lote L7 (B-ui-1, B-ui-2, B-ui-3, B-io-1): teclado en role="button", media query reactiva, buildPlan concurrente.
import { describe, expect, it } from 'vitest';
import { h, render } from 'preact';
import { activateKey, Row } from '../src/ui/kit';
import { buildPlan } from '../src/io/import';
import { MemoryBackend } from '../src/vault/memory';

const key = (el: Element, k: string) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};

describe('B-ui-1 · Row con role="button"', () => {
  it('Enter y Espacio activan; otra tecla no; Espacio no desplaza la página', () => {
    const root = document.createElement('div');
    let n = 0;
    render(h(Row, { k: 'a', onClick: () => n++ }), root);
    const row = root.querySelector('[role="button"]')!;
    expect(key(row, 'Enter').defaultPrevented).toBe(true);
    expect(key(row, ' ').defaultPrevented).toBe(true);
    key(row, 'a');
    expect(n).toBe(2);
  });
  it('una tecla en un control hijo no activa la fila', () => {
    let n = 0;
    const handler = activateKey(() => n++);
    const parent = document.createElement('div');
    const child = document.createElement('button');
    parent.append(child);
    parent.addEventListener('keydown', handler as EventListener);
    key(child, 'Enter');
    expect(n).toBe(0);
  });
});

describe('B-io-1 · buildPlan compara existentes en paralelo', () => {
  it('con muchos existentes, hay más de una lectura en vuelo y el resultado es el mismo', async () => {
    const m = new MemoryBackend();
    const files = Array.from({ length: 40 }, (_, i) => ({ path: `notes/n${i}.md`, data: new TextEncoder().encode(`x${i}`) }));
    for (const f of files) await m.write(f.path, i0(f.data));
    let live = 0, peak = 0;
    const read = m.read.bind(m);
    m.read = async (p: string) => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 2)); live--; return read(p); };
    const plan = await buildPlan(m, [...files.slice(0, 39), { path: 'notes/n39.md', data: new TextEncoder().encode('otro') }]);
    expect(plan.map((p) => p.status).filter((s) => s === 'same')).toHaveLength(39);
    expect(plan.find((p) => p.path === 'notes/n39.md')!.status).toBe('conflict');
    expect(plan.map((p) => p.path)).toEqual([...plan.map((p) => p.path)].sort((a, b) => a.localeCompare(b)));
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(8);
  });
});
const i0 = (d: Uint8Array) => d;

describe('B-ui-3 · useMedia reactivo', () => {
  it('cambia al disparar el evento de la media query', async () => {
    const { useMedia } = await import('../src/ui/kit');
    let listener: () => void = () => {};
    const mq = { matches: false, addEventListener: (_: string, f: () => void) => (listener = f), removeEventListener: () => {} };
    (globalThis as { matchMedia?: unknown }).matchMedia = () => mq;
    const root = document.createElement('div');
    const C = () => h('i', null, String(useMedia('(max-width: 899px)')));
    render(h(C, null), root);
    await new Promise((r) => setTimeout(r, 150)); // preact corre los efectos tras el pintado
    expect(root.textContent).toBe('false');
    mq.matches = true;
    listener();
    await new Promise((r) => setTimeout(r, 50));
    expect(root.textContent).toBe('true');
  });
});
