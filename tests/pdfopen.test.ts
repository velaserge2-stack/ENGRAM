import { describe, expect, it, vi } from 'vitest';

// pdf.js falso: el transporte se captura para llamar a `requestDataRange` a mano
const h = vi.hoisted(() => ({ transport: null as null | { requestDataRange(b: number, e: number): void; onDataRange: (b: number, d: Uint8Array) => void }, destroyed: 0 }));
vi.mock('../src/io/extract', () => ({
  pdfjs: async () => ({
    PDFDataRangeTransport: class { constructor() { h.transport = this as never; } requestDataRange() {} onDataRange() {} },
    getDocument: () => ({ promise: Promise.resolve({ numPages: 1, getPage: async () => ({}) }), destroy: async () => { h.destroyed++; } }),
  }),
}));

import { openPdfFile } from '../src/pdf/open';

const tick = () => new Promise((r) => setTimeout(r, 0));
function flaky(failures: number) {
  let n = 0;
  const blob = new Blob(['x'.repeat(1000)]);
  const slice = blob.slice.bind(blob);
  blob.slice = ((b?: number, e?: number) => {
    const s = slice(b, e);
    if (b === 0) return s; // cabecera
    if (n++ < failures) s.arrayBuffer = () => Promise.reject(new Error('lectura'));
    return s;
  }) as never;
  return blob;
}

describe('B-pdf-1: fallo de lectura de rango tras abrir', () => {
  it('reintenta una vez y entrega el rango', async () => {
    const onError = vi.fn();
    const onData = vi.fn();
    await openPdfFile(flaky(1), onError);
    h.transport!.onDataRange = onData;
    h.transport!.requestDataRange(10, 20);
    await tick(); await tick();
    expect(onData).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });
  it('si el reintento falla: destruye el documento y avisa', async () => {
    const onError = vi.fn();
    h.destroyed = 0;
    await openPdfFile(flaky(2), onError);
    h.transport!.requestDataRange(10, 20);
    await tick(); await tick(); await tick();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(h.destroyed).toBe(1);
  });
});
