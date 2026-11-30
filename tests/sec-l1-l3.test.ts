// @vitest-environment jsdom
// Seguridad L1 (imágenes remotas en Markdown) y L3 (zip con imagen/PDF falsos).
import { describe, expect, it } from 'vitest';
import { renderMarkdown, sanitize } from '../src/md/render';
import { buildZip, parseZip } from '../src/io/zip';

describe('L1 · <img src> solo local', () => {
  it('quita src remotos; deja relativas, blob: y data:image/', () => {
    expect(renderMarkdown('![x](https://evil.example/t.png)')).not.toMatch(/src=/);
    expect(renderMarkdown('![x](//evil.example/t.png)')).not.toMatch(/src=/);
    expect(renderMarkdown('![x](media/a.png)')).toContain('src="media/a.png"');
    expect(renderMarkdown('![x](blob:abc)')).toContain('src="blob:abc"');
    expect(renderMarkdown('![x](data:image/png;base64,AAAA)')).toContain('src="data:image/png');
    expect(renderMarkdown('![[foto.png]]')).toContain('data-media="foto.png"');
  });
  it('HTML importado (docx) también', () => {
    expect(sanitize('<img src="https://evil.example/t.png">')).not.toMatch(/src=/);
    expect(sanitize('<img src="data:image/png;base64,AAAA">')).toContain('src="data:image/png');
  });
});

describe('L3 · parseZip valida imágenes y PDF', () => {
  it('omite entradas cuyo contenido no coincide con la extensión', async () => {
    const html = new TextEncoder().encode('<html>x</html>');
    const ok = new Uint8Array([255, 216, 255, 1, 2]);
    const z = await parseZip(await buildZip([{ path: 'media/fake.png', data: html }, { path: 'docs/fake.pdf', data: html }, { path: 'media/ok.jpg', data: ok }, { path: 'notes/a.md', data: html }], 'v', new Date(0)));
    const paths = z.files.map((f) => f.path);
    expect(paths).toContain('media/ok.jpg');
    expect(paths).toContain('notes/a.md');
    expect(paths).not.toContain('media/fake.png');
    expect(paths).not.toContain('docs/fake.pdf');
    expect(z.warnings.some((w) => w.includes('fake.png'))).toBe(true);
  });
});
