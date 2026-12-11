/**
 * Abrir un PDF sin cargarlo entero (Prompt 11 · Fase 2). pdf.js pide rangos de bytes a un
 * transporte propio (`PDFDataRangeTransport`) que los lee del `File` con `slice()`; con
 * `disableAutoFetch` solo se leen las partes que hacen falta para lo que se muestra.
 * No se usa una URL `blob:` con fetch: el CSP (`connect-src 'self'`) la bloquea y no se relaja.
 * Si el backend no da un `File` (memoria), se construye uno con los bytes (ruta de respaldo).
 */
import { pdfjs } from '../io/extract';
import { countGetPage, perf } from '../lib/perf';

type PdfLib = Awaited<ReturnType<typeof pdfjs>>;
export type PDFDoc = Awaited<ReturnType<PdfLib['getDocument']>['promise']>;
interface FileSource { file?(path: string): Promise<File>; read(path: string): Promise<Uint8Array> }

/** Tamaño de cada rango pedido a pdf.js (bytes). */
const RANGE_CHUNK = 256 * 1024;

export async function fileOf(vault: FileSource, path: string): Promise<File> {
  if (vault.file) return vault.file(path);
  return new File([(await vault.read(path)) as BlobPart], path.split('/').pop() ?? 'doc.pdf');
}

/** Abre por rangos. `destroy()` libera el documento y su worker. `onError`: fallo de lectura tras abrir (ya reintentado una vez). */
export async function openPdfFile(file: Blob, onError?: (e: unknown) => void): Promise<{ doc: PDFDoc; destroy: () => Promise<void> }> {
  const lib = await pdfjs();
  const head = new Uint8Array(await file.slice(0, Math.min(file.size, RANGE_CHUNK)).arrayBuffer());
  let onFail: (e: unknown) => void = () => {};
  const failed = new Promise<never>((_, rej) => { onFail = rej; });
  failed.catch(() => {}); // sin oyente tras abrir: no es un rechazo sin atender
  let opened = false;
  const transport = new lib.PDFDataRangeTransport(file.size, head);
  transport.requestDataRange = (begin: number, end: number) => {
    perf.inc('rangeReads');
    perf.inc('rangeBytes', end - begin);
    // si la lectura falla, pdf.js esperaría ese rango para siempre: se reintenta una vez; si vuelve a fallar
    // se destruye la tarea (los trabajos colgados terminan y liberan su hueco) y el error llega a quien abre
    const read = () => file.slice(begin, end).arrayBuffer();
    void read().catch(read).then((b) => transport.onDataRange(begin, new Uint8Array(b)), (e) => {
      if (!opened) onFail(e); else onError?.(e);
      void task.destroy();
    }).catch(() => {}); // onDataRange puede lanzar tras destroy: no es un rechazo sin atender
  };
  const task = lib.getDocument({ range: transport, rangeChunkSize: RANGE_CHUNK, disableAutoFetch: true, disableStream: true });
  const doc = countGetPage(await Promise.race([task.promise, failed]));
  opened = true;
  return { doc, destroy: () => task.destroy() };
}
