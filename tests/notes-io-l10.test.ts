// @vitest-environment jsdom
import { PDFPage } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { paraMap } from '../src/notes/format';
import { htmlToMarkdown, markdownToPdf } from '../src/notes/io';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('B-notes-8 · imágenes data: pegadas', () => {
  it('se guardan con el callback y quedan como ![[nombre]]', async () => {
    const got: Blob[] = [];
    const md = await htmlToMarkdown(`<p>x</p><img src="data:image/png;base64,${PNG}">`, async (b) => (got.push(b), 'p.png'));
    expect(md).toBe('x\n\n![[p.png]]\n');
    expect(got[0]!.type).toBe('image/png');
    expect(got[0]!.size).toBeGreaterThan(10);
  });
  it('data:image/jpg se guarda como image/jpeg (no .bin)', async () => {
    let type = '';
    await htmlToMarkdown(`<img src="data:image/jpg;base64,${PNG}">`, async (b) => (type = b.type, 'a.jpg'));
    expect(type).toBe('image/jpeg');
  });
  it('sin callback o si falla el guardado: se descartan, nunca base64 en el .md', async () => {
    expect(await htmlToMarkdown(`<p>x</p><img src="data:image/png;base64,${PNG}">`)).not.toContain('base64');
    expect(await htmlToMarkdown(`<p>x</p><img src="data:image/png;base64,${PNG}">`, async () => null)).toBe('x\n');
  });
  it('SVG y tipos no imagen no se guardan', async () => {
    const save = vi.fn(async () => 'a.svg');
    const md = await htmlToMarkdown('<p>x</p><img src="data:image/svg+xml;base64,PHN2Zy8+"><img src="data:text/html;base64,PGI+">', save);
    expect(save).not.toHaveBeenCalled();
    expect(md).toBe('x\n');
  });
});

describe('B-notes-11 · paraMap', () => {
  it('empareja duplicados en orden', () => {
    expect([...paraMap('a\n\nb\n\na', 'a\n\na\n\nb')]).toEqual([[0, 0], [1, 2], [2, 1]]);
  });
  it('escala: 30 000 párrafos en < 400 ms', () => {
    const body = Array.from({ length: 30000 }, (_, i) => `párrafo ${i}`).join('\n\n');
    const t0 = performance.now();
    expect(paraMap(body, body).size).toBe(30000);
    expect(performance.now() - t0).toBeLessThan(400);
  });
});

describe('B-notes-12 · sangría de código en el PDF', () => {
  it('la línea de código conserva sus espacios iniciales', async () => {
    const xs: string[] = [];
    const spy = vi.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function (this: PDFPage, t: string) { xs.push(t); return undefined as never; } as never);
    await markdownToPdf('```\nroot\n    hijo\n```', 'T', async () => null);
    spy.mockRestore();
    expect(xs).toContain('    hijo');
  });
  it('el código en línea y el texto normal no cambian (sin espacios iniciales)', async () => {
    const xOfDos = async (md: string) => {
      let x = -1;
      const spy = vi.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function (this: PDFPage, t: string, o?: { x?: number }) { if (t === 'dos') x = o!.x!; return undefined as never; } as never);
      await markdownToPdf(md, 'T', async () => null);
      spy.mockRestore();
      return x;
    };
    const base = await xOfDos('`dos` tres');
    expect(base).toBeGreaterThan(0);
    expect(await xOfDos('`  dos` tres')).toBe(base);
  });
});
