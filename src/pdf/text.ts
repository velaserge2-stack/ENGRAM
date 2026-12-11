/** Texto de todas las páginas (minúsculas) para el buscador del visor. Misma forma que la caché `pdf-text`. */
import type { PDFDoc } from './open';

export const pageText = (items: unknown[]) => items.map((x) => (x as { str?: string }).str ?? '').join(' ').toLowerCase();

/** Método original: hilo principal, página por página. `step` se llama cada 4 páginas (progreso y ceder el hilo); `alive` false cancela. */
export async function textsMain(doc: PDFDoc, step?: (done: number) => void, alive: () => boolean = () => true): Promise<string[] | null> {
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    if (!alive()) return null;
    const pg = await doc.getPage(i);
    try { out.push(pageText((await pg.getTextContent()).items)); } finally { pg.cleanup(); }
    if (i % 4 === 0) { step?.(i); await new Promise((r) => setTimeout(r, 0)); }
  }
  return out;
}

/** Lo que hace el buscador en la primera búsqueda sin caché. */
export const allTexts = async (doc: PDFDoc, _file: Blob) => (await textsMain(doc))!;
