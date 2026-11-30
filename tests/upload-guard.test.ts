import { describe, expect, it } from 'vitest';
import { mismatch, sniff } from '../src/lib/upload-guard';

const b = (...x: number[]) => new Uint8Array([...x, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const txt = new TextEncoder().encode('hola esto es texto');

describe('upload-guard', () => {
  it('reconoce firmas', () => {
    expect(sniff(b(0x89, 0x50, 0x4e, 0x47))).toBe('png');
    expect(sniff(b(0xff, 0xd8, 0xff))).toBe('jpg');
    expect(sniff(b(0x47, 0x49, 0x46, 0x38))).toBe('gif');
    expect(sniff(b(0x25, 0x50, 0x44, 0x46, 0x2d))).toBe('pdf');
    expect(sniff(b(0x50, 0x4b, 3, 4))).toBe('zip');
    expect(sniff(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe('webp');
    expect(sniff(txt)).toBeNull();
  });
  it('rechaza .png con texto', () => expect(mismatch(txt, txt.length, 'a.png')).toBe(true));
  it('rechaza MIME declarado falso', () => expect(mismatch(txt, 10, 'x', 'image/jpeg')).toBe(true));
  it('acepta png real y formatos no comprobables', () => {
    expect(mismatch(b(0x89, 0x50, 0x4e, 0x47), 100, 'a.png')).toBe(false);
    expect(mismatch(txt, 10, 'a.heic')).toBe(false);
    expect(mismatch(txt, 10, 'a.svg', 'image/svg+xml')).toBe(false);
  });
  it('rechaza imagen demasiado grande', () => expect(mismatch(b(0x89, 0x50, 0x4e, 0x47), 60 * 1024 * 1024, 'a.png')).toBe(true));
  it('acepta imagen con firma de otra imagen (.png que es JPEG)', () => {
    expect(mismatch(b(0xff, 0xd8, 0xff), 100, 'a.png')).toBe(false);
    expect(mismatch(b(0xff, 0xd8, 0xff), 100, 'x', 'image/png')).toBe(false);
  });
  it('rechaza imagen declarada con firma que no es imagen', () => {
    expect(mismatch(b(0x25, 0x50, 0x44, 0x46, 0x2d), 100, 'a.png')).toBe(true);
    expect(mismatch(b(0x50, 0x4b, 3, 4), 100, 'a.jpg')).toBe(true);
  });
  it('PDF con basura inicial dentro de 1024 B', () => {
    const h = new Uint8Array(1024);
    h.set([0x25, 0x50, 0x44, 0x46, 0x2d], 500);
    expect(mismatch(h, 100, 'a.pdf')).toBe(false);
    expect(mismatch(new Uint8Array(1024), 100, 'a.pdf')).toBe(true);
    expect(mismatch(b(0x89, 0x50, 0x4e, 0x47), 100, 'a.pdf')).toBe(true);
  });
});
