// Diagramas Mermaid en notas (bloque ```mermaid). Solo se importa con `import()` desde `mount.ts`: el paquete pesa y
// sus piezas por tipo de diagrama llegan bajo demanda (el SW las guarda al primer uso; ver `vite.config.ts`).
// El SVG sale como `<img>` con data URL: aislado, sin ejecutar scripts, y `securityLevel: 'strict'`.
import type { Mermaid } from 'mermaid';

export type MermaidResult = { ok: true; url: string } | { ok: false; error: string };

export const MAX_SRC = 50_000, MAX_LINES = 1500, MAX_CACHE = 30, MAX_BYTES = 8_000_000, TIMEOUT = 15_000;
const cache = new Map<string, MermaidResult>();
let bytes = 0, lib: Mermaid | null = null, themed: boolean | null = null, chain: Promise<unknown> = Promise.resolve(), n = 0, held: Promise<unknown> = Promise.resolve();

/** Una llamada a la vez (`mermaid.render` no es concurrente); un fallo no rompe la cola. */
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const p = chain.then(job, job);
  chain = p.catch(() => undefined);
  return p;
}

const LOAD = /dynamically imported module|module script|importing a module|Load failed|Failed to fetch/i;
const MW = Object.fromEntries(['flowchart', 'sequence', 'class', 'state', 'er', 'gantt', 'pie', 'journey', 'gitGraph', 'timeline', 'quadrantChart', 'xyChart', 'requirement', 'c4', 'sankey', 'packet', 'block', 'architecture', 'kanban', 'radar', 'mindmap'].map((k) => [k, { useMaxWidth: false }]));
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').trim().slice(0, 300);

export function renderMermaid(src: string, dark: boolean): Promise<MermaidResult> {
  if (src.length > MAX_SRC || src.split('\n', MAX_LINES + 1).length > MAX_LINES) return Promise.resolve({ ok: false, error: 'big' });
  const key = (dark ? 'd' : 'l') + src;
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return Promise.resolve(hit); }
  return enqueue(async (): Promise<MermaidResult> => {
    const id = `mmd${++n}`;
    await held; // un render que pasó el tiempo sigue vivo: no se lanza otro encima
    try {
      if (!lib) { try { lib = (await import('mermaid')).default; } catch { return { ok: false, error: 'load' }; } }
      if (themed !== dark) {
        lib.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'neutral', logLevel: 5, suppressErrorRendering: true, htmlLabels: false, ...MW, flowchart: { htmlLabels: false, useMaxWidth: false }, maxTextSize: MAX_SRC, maxEdges: 500, fontFamily: 'sans-serif' } as Parameters<Mermaid['initialize']>[0]);
        themed = dark;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const real = lib.render(id, src);
      const { svg } = await Promise.race([real, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('timeout')), TIMEOUT); })]).catch((e: unknown) => {
        // shortcut: si el render no termina en otro TIMEOUT se suelta igual (evita bloquear la cola para siempre)
        if (e instanceof Error && e.message === 'timeout') held = Promise.race([real.catch(() => undefined), new Promise((r) => setTimeout(r, TIMEOUT))]);
        throw e;
      }).finally(() => clearTimeout(timer));
      const r: MermaidResult = { ok: true, url: 'data:image/svg+xml,' + encodeURIComponent(svg) };
      cache.set(key, r); bytes += r.url.length;
      while (cache.size > MAX_CACHE || (bytes > MAX_BYTES && cache.size > 1)) { const k = cache.keys().next().value!; const o = cache.get(k)!; if (o.ok) bytes -= o.url.length; cache.delete(k); }
      return r;
    } catch (e) {
      const m = msg(e);
      return { ok: false, error: e instanceof Error && e.message === 'timeout' ? 'timeout' : LOAD.test(m) && !/syntax|parse/i.test(m) ? 'load' : m };
    } finally {
      document.getElementById(id)?.remove(); document.getElementById('d' + id)?.remove(); // restos de un fallo
    }
  });
}

/** Solo para pruebas. */
export function resetMermaid(): void { cache.clear(); bytes = 0; lib = null; themed = null; chain = Promise.resolve(); held = Promise.resolve(); }
