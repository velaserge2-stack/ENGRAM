import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mermaidFence } from '../src/notes/diagramtype';
import { compatibleMarkdown } from '../src/notes/io';

const def = async (id: string, src: string) => { if (src.includes('BAD')) throw new Error('Parse error\n  on line 1  '.padEnd(500, 'x')); return { svg: `<svg id="${id}">${src}</svg>` }; };
const render = vi.fn(def);
const initialize = vi.fn();
vi.mock('mermaid', () => ({ default: { render, initialize } }));

const doc = { getElementById: () => null } as unknown as Document;
beforeEach(async () => {
  (globalThis as { document?: unknown }).document = doc;
  render.mockReset(); render.mockImplementation(def); initialize.mockClear();
  (await import('../src/diagrams/mermaid')).resetMermaid();
});

describe('renderMermaid', () => {
  it('devuelve una data URL SVG y cachea por (texto, tema)', async () => {
    const { renderMermaid } = await import('../src/diagrams/mermaid');
    const a = await renderMermaid('graph TD; A-->B', false);
    expect(a.ok && a.url.startsWith('data:image/svg+xml,')).toBe(true);
    await renderMermaid('graph TD; A-->B', false);
    expect(render).toHaveBeenCalledTimes(1);
    await renderMermaid('graph TD; A-->B', true);
    expect(render).toHaveBeenCalledTimes(2);
    expect(initialize).toHaveBeenLastCalledWith(expect.objectContaining({ securityLevel: 'strict', startOnLoad: false, theme: 'dark' }));
  });
  it('error de sintaxis: ok:false, mensaje en una línea de ≤ 300 y la cola sigue', async () => {
    const { renderMermaid } = await import('../src/diagrams/mermaid');
    const [bad, good] = await Promise.all([renderMermaid('BAD', false), renderMermaid('graph LR; A-->B', false)]);
    expect(bad.ok).toBe(false);
    if (!bad.ok) { expect(bad.error.length).toBeLessThanOrEqual(300); expect(bad.error).not.toMatch(/\n/); }
    expect(good.ok).toBe(true);
  });
  it('no concurrente: una llamada a la vez, con ids distintos', async () => {
    const { renderMermaid } = await import('../src/diagrams/mermaid');
    let live = 0, max = 0;
    render.mockImplementation(async (id: string, src: string) => { live++; max = Math.max(max, live); await new Promise((r) => setTimeout(r, 5)); live--; return { svg: `<svg id="${id}">${src}</svg>` }; });
    await Promise.all([1, 2, 3].map((n) => renderMermaid('graph TD; A-->B' + n, false)));
    expect(max).toBe(1);
    expect(new Set(render.mock.calls.map((c) => c[0])).size).toBe(3);
  });
  it('texto demasiado grande: ok:false sin llamar a mermaid', async () => {
    const { renderMermaid, MAX_SRC } = await import('../src/diagrams/mermaid');
    expect(await renderMermaid('a'.repeat(MAX_SRC + 1), false)).toEqual({ ok: false, error: 'big' });
    expect(render).not.toHaveBeenCalled();
  });
  it('caché acotada (LRU)', async () => {
    const { renderMermaid, MAX_CACHE } = await import('../src/diagrams/mermaid');
    for (let i = 0; i <= MAX_CACHE; i++) await renderMermaid('graph TD; A-->B' + i, false);
    render.mockClear();
    await renderMermaid('graph TD; A-->B0', false); // el más viejo salió
    expect(render).toHaveBeenCalledTimes(1);
  });
});

describe('límites y fallos de carga', () => {
  it('demasiadas líneas: ok:false big sin llamar a mermaid', async () => {
    const { renderMermaid, MAX_LINES } = await import('../src/diagrams/mermaid');
    expect(await renderMermaid('A-->B\n'.repeat(MAX_LINES + 1), false)).toEqual({ ok: false, error: 'big' });
    expect(render).not.toHaveBeenCalled();
  });
  it('un fallo de carga de un chunk pide conexión (load); una sintaxis mala conserva su mensaje', async () => {
    const { renderMermaid } = await import('../src/diagrams/mermaid');
    render.mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module: x.js'));
    expect(await renderMermaid('graph TD; L-->M', false)).toEqual({ ok: false, error: 'load' });
    const bad = await renderMermaid('BAD', false);
    expect(bad.ok === false && bad.error.startsWith('Parse error')).toBe(true);
  });
  it('B-diag-1: tras el tiempo agotado el siguiente espera al render real (sin concurrencia)', async () => {
    const { renderMermaid, TIMEOUT } = await import('../src/diagrams/mermaid');
    await renderMermaid('graph TD; W-->X', false);
    vi.useFakeTimers();
    try {
      let live = 0, max = 0, finish!: () => void;
      render.mockImplementation(async (id: string, src: string) => {
        live++; max = Math.max(max, live);
        if (src.includes('SLOW')) await new Promise<void>((r) => { finish = r; });
        live--; return { svg: `<svg id="${id}">${src}</svg>` };
      });
      const slow = renderMermaid('graph TD; SLOW', false), next = renderMermaid('graph TD; U-->V', false);
      await vi.advanceTimersByTimeAsync(TIMEOUT + 1);
      expect(await slow).toEqual({ ok: false, error: 'timeout' });
      expect(render).toHaveBeenCalledTimes(2); // el de carga + SLOW; el siguiente aún espera
      finish();
      expect((await next).ok).toBe(true);
      expect(max).toBe(1);
    } finally { vi.useRealTimers(); }
  });
  it('tiempo agotado: libera la cola', async () => {
    const { renderMermaid, TIMEOUT } = await import('../src/diagrams/mermaid');
    await renderMermaid('graph TD; W-->X', false); // carga la biblioteca antes de simular el reloj
    vi.useFakeTimers();
    try {
      render.mockImplementationOnce(() => new Promise(() => undefined));
      const slow = renderMermaid('graph TD; S-->T', false), next = renderMermaid('graph TD; U-->V', false);
      await vi.advanceTimersByTimeAsync(2 * TIMEOUT + 2); // un render colgado retiene la cola a lo sumo otro TIMEOUT
      expect(await slow).toEqual({ ok: false, error: 'timeout' });
      expect((await next).ok).toBe(true);
    } finally { vi.useRealTimers(); }
  });
  it('la caché también se acota por bytes', async () => {
    const { renderMermaid, MAX_BYTES } = await import('../src/diagrams/mermaid');
    const big = 'x'.repeat(Math.floor(MAX_BYTES / 2) + 10);
    render.mockImplementation(async (id: string) => ({ svg: big + id }));
    await renderMermaid('graph TD; B1-->B2', false); await renderMermaid('graph TD; B3-->B4', false);
    render.mockClear();
    await renderMermaid('graph TD; B3-->B4', false); // reciente: sigue
    expect(render).not.toHaveBeenCalled();
    await renderMermaid('graph TD; B1-->B2', false); // la más vieja salió
    expect(render).toHaveBeenCalledTimes(1);
  });
});

describe('fence mermaid', () => {
  it('lo reconoce y no confunde otros lenguajes', () => {
    expect(mermaidFence('```mermaid\ngraph TD\nA-->B\n```')).toBe('graph TD\nA-->B');
    expect(mermaidFence('```mapa\nx\n```')).toBeNull();
  });
  it('exportar Markdown compatible lo deja intacto (A[[x]] no es enlace)', () => {
    const f = '```mermaid\ngraph TD\nA[[Sub]] --> B\n```';
    const out = compatibleMarkdown(`[[Otra]]\n\n${f}\n`, { links: true, colors: 'html' });
    expect(out).toContain(f);
    expect(out).toContain('[Otra](Otra.md)');
  });
});
