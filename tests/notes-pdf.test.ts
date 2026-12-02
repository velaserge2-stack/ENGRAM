// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { PDFDocument, PDFName } from 'pdf-lib';
import { markdownToPdf } from '../src/notes/io';

function makePng(w = 4, h = 2): Uint8Array {
  const crc = (b: Uint8Array) => {
    let c = -1;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ -1) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, w);
  iv.setUint32(4, h);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const raw = new Uint8Array(h * (1 + w * 3));
  const idat = new Uint8Array(deflateSync(raw));
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const c1 = chunk('IHDR', ihdr), c2 = chunk('IDAT', idat), c3 = chunk('IEND', new Uint8Array(0));
  const png = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  let off = 0;
  for (const p of [sig, c1, c2, c3]) { png.set(p, off); off += p.length; }
  return png;
}

function makeJpg(w = 200, h = 100): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x0b, 0x08, (h >> 8) & 0xff, h & 0xff, (w >> 8) & 0xff, w & 0xff, 0x01, 0x01, 0x11, 0x00,
    0xff, 0xd9,
  ]);
}

describe('exportar .md → .pdf', () => {
  it('genera Blob application/pdf con cabecera %PDF- parseable por PDFDocument.load', async () => {
    const blob = await markdownToPdf('# Mi Nota\n\nPárrafo inicial.', 'Mi Nota', async () => null);
    expect(blob.type).toBe('application/pdf');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe('%PDF-');
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    const { width, height } = pdf.getPage(0).getSize();
    expect(width).toBeCloseTo(595.28, 1);
    expect(height).toBeCloseTo(841.89, 1);
  });

  it('soporta español, acentos, símbolos fuera de WinAnsi y emojis sin lanzar', async () => {
    const md = [
      '# Ecuación clínica: café, ñandú, pingüino ¡Ojo! ¿Listo?',
      '',
      'Si x → y y a ← b, entonces α ≤ β, γ ≥ δ, p ≠ q, ±5%, • ítem — “comillas” ‘simples’… 🚀✅',
    ].join('\n');
    const blob = await markdownToPdf(md, 'Título único', async () => null);
    const pdf = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()));
    expect(pdf.getPageCount()).toBe(1);
  });

  it('soporta sintaxis engrama, elementos de bloque y pagina >1 página con texto largo', async () => {
    const longPara = Array.from({ length: 45 }, (_, i) => `Párrafo ${i + 1}: contenido extenso con [[Nota|Alias]], ==resaltado==, ++subrayado++ y [rojo]{.rojo} para forzar salto de página automático.`).join('\n\n');
    const md = [
      '## Subtítulo centrado {.centro}',
      '### H3\n#### H4\n##### H5\n###### H6',
      'Texto a la derecha {.der}',
      'Texto justificado con suficientes palabras para ocupar línea {.justificado}',
      '- viñeta uno\n- [x] tarea hecha\n- [ ] tarea pendiente',
      '1. primero\n2. segundo',
      '> [!note] Aviso\n> cita con barra vertical',
      '```ts\nconst x = 1; // código con línea suficientemente larga para envolver en Courier sin salirse del margen útil del documento PDF\n```',
      '| Columna A | Columna B |\n|---|---|\n| valor 1 | valor 2 |',
      '---',
      longPara,
    ].join('\n\n');
    const blob = await markdownToPdf(md, 'Documento Largo', async () => null);
    const pdf = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()));
    expect(pdf.getPageCount()).toBeGreaterThan(1);
  });

  it('incrusta PNG/JPG válida y convierte formato no nativo vía opts.convert', async () => {
    const pngBytes = makePng(4, 2);
    const jpgBytes = makeJpg(200, 100);
    const webpStub = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    const converted: string[] = [];
    const md = '![[foto.jpg|200|centro]]\n\n![[dibujo.png|50%]]\n\n![[extra.webp]]';
    const blob = await markdownToPdf(
      md,
      'Imágenes',
      async (name) => (name === 'foto.jpg' ? jpgBytes : name === 'dibujo.png' ? pngBytes : name === 'extra.webp' ? webpStub : null),
      { convert: async () => ({ data: pngBytes, type: 'png' }), converted },
    );
    expect(converted).toEqual(['extra.webp']);
    const pdf = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()));
    const xobj = pdf.getPage(0).node.Resources()?.lookup(PDFName.of('XObject'));
    expect(xobj).toBeDefined();
  });
});
