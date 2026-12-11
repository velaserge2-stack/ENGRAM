import { errMsg, t } from '../i18n';
/**
 * Importar (SPEC §5): .md sueltos, carpetas (webkitdirectory) y .zip de bóveda.
 * Siempre en dos pasos: plan con vista previa → aplicar con la decisión del usuario.
 */
import { parseFrontmatter } from '../lib/frontmatter';
import { basename, extname, normalizePath, withSuffix } from '../vault/paths';
import { batch, type BatchOptions } from '../vault/safe';
import type { VaultAdapter } from '../vault/types';
import { appendLines, blobChecksum, bytesEqual, decodeText, walk } from '../vault/util';
import { LIMITS } from './limits';
import { HEAD, mismatch } from '../lib/upload-guard';
import type { ApkgResult } from './apkg';
import type { LogEntry } from '../srs/engine';
import { unzipSync } from 'fflate';
import { isExportable, parseZip, type VaultFile } from './zip';
import { exactSize, mediaBlob } from './zipblob';
import { readZipIndex, type ZipRef } from './zipindex';
import { isNexusContent, NEXUS_BLOCKED_MSG } from '../lib/guard';
import { tieneSello } from '../lib/seal';

const VAULT_ROOTS = ['decks/', 'notes/', 'media/', 'templates/', 'exams-bank/', 'exams/', 'docs/', 'calendar/', '.app/'];
const IMAGE_OR_AUDIO = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'svg', 'avif', 'bmp', 'mp3', 'm4a', 'wav', 'ogg', 'aac']);

type Kind = 'deck' | 'note' | 'media' | 'doc' | 'app' | 'other';

function kindOf(path: string): Kind {
  if (path.startsWith('decks/')) return 'deck';
  if (path.startsWith('notes/') || path.startsWith('templates/')) return 'note';
  if (path.startsWith('media/')) return 'media';
  if (path.startsWith('.app/')) return 'app';
  if (path.startsWith('docs/')) return 'doc';
  return 'other';
}

/** Tope de bytes donde se busca el cierre del frontmatter. */
const FM_SCAN = 65536;

/** Ubica un archivo suelto (sin estructura de bóveda) en su carpeta. */
export function placeLoose(relPath: string, data: Uint8Array): string {
  const p = normalizePath(relPath);
  if (VAULT_ROOTS.some((r) => p.startsWith(r))) return p;
  const ext = extname(p);
  if (ext === 'md' || ext === 'markdown') {
    const fm = parseFrontmatter(decodeText(data.subarray(0, FM_SCAN)));
    const name = p.replace(/\.(markdown|md)$/i, '.md');
    if (fm.data.deck) return 'decks/' + name;
    if (fm.data.banco) return 'exams-bank/' + name;
    if (fm.data.examen && fm.data.fecha) return 'exams/' + name;
    return 'notes/' + name;
  }
  if (ext === 'ics') return 'calendar/' + basename(p);
  if (IMAGE_OR_AUDIO.has(ext)) return 'media/' + basename(p);
  return 'docs/' + p;
}

/** File de un <input>; con carpeta, `webkitRelativePath` trae "Carpeta/sub/archivo". */
export interface IncomingFile {
  name: string;
  relativePath?: string;
  bytes: () => Promise<Uint8Array>;
  /** El File original (Prompt 11): los binarios grandes sueltos se escriben por trozos desde aquí. */
  file?: File;
}

/** Binarios sueltos a partir de este tamaño no se leen: viajan como File y se escriben por trozos. */
export const STREAM_FROM = 8 * 1024 * 1024;
const STREAMABLE = /^(pdf|docx|pptx|xlsx|mp3|m4a|wav|aac|mp4|mov|jpe?g|png|heic|webp|gif)$/;

export function fromFileList(list: FileList | File[]): IncomingFile[] {
  return [...list].map((f) => ({
    name: f.name,
    relativePath: (f as File & { webkitRelativePath?: string }).webkitRelativePath || undefined,
    bytes: async () => new Uint8Array(await f.arrayBuffer()),
    file: f,
  }));
}

interface Gathered {
  files: VaultFile[];
  warnings: string[];
  fromVaultZip: boolean;
  /** historial importado (p. ej. revlog de Anki) para combinar con reviews.jsonl */
  log: LogEntry[];
  /** Paquetes de Anki que no se pudieron leer, con su causa (la hoja lo muestra en grande). */
  failures: { name: string; code: string; message: string }[];
  /** Resumen de lo leído de paquetes de Anki (antes de confirmar). */
  anki: { decks: number; cards: number; media: number; reviews: number } | null;
}

interface GatherOptions {
  /** Paquete de Anki leído por trozos desde el File (sin cargarlo entero): medios como entradas perezosas. */
  apkgFile?: (file: Blob, name: string) => Promise<ApkgResult>;
  apkg?: (bytes: Uint8Array, name: string) => Promise<ApkgResult>;
}

/** ¿Es un zip con una colección de Anki? Solo mira los nombres del índice (no descomprime). */
export function isAnkiZip(data: Uint8Array): boolean {
  if (!(data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04)) return false;
  let found = false;
  try {
    unzipSync(data, { filter: (f) => { if (/^collection\.anki2(1b?)?$/.test(f.name)) found = true; return false; } });
  } catch {
    return false;
  }
  return found;
}

/** Medio de un .apkg: se produce al pedirlo; el tope total declarado se descuenta una sola vez por medio. */
function lazyMedia(file: Blob, ref: ZipRef, name: string, budget: { left: number }): () => Promise<Blob> {
  let charged = false;
  return async () => {
    const b = await mediaBlob(file, ref, name);
    if (!charged && (budget.left -= b.size) < 0) throw Object.assign(new Error(t('apkg.descomprimido_demasiado_grande', { mb: Math.round(LIMITS.maxApkgTotalBytes / 1048576) })), { code: 'too-big' });
    charged = true;
    return b;
  };
}

/** ¿El File es un zip con colección de Anki? Solo lee el directorio central. */
const ankiFile = (file: Blob) => readZipIndex(file).then((ix) => ix.some((e) => /^collection\.anki2(1b?)?$/.test(e.name)), () => false);

export async function gather(incoming: IncomingFile[], opts: GatherOptions = {}): Promise<Gathered> {
  const files: VaultFile[] = [];
  const warnings: string[] = [];
  const log: LogEntry[] = [];
  const failures: Gathered['failures'] = [];
  let anki = null as Gathered['anki'];
  let fromVaultZip = false;
  // Carpeta elegida: quitar el primer segmento (nombre de la carpeta) si dentro hay estructura de bóveda
  const rels = incoming.map((f) => f.relativePath).filter(Boolean) as string[];
  const stripRoot =
    rels.length > 0 && rels.some((r) => VAULT_ROOTS.some((root) => r.split('/').slice(1).join('/').startsWith(root)));
  /** Suma un paquete de Anki ya convertido al lote. `file`: si los medios son referencias a este archivo. */
  const addApkg = async (name: string, run: () => Promise<ApkgResult>, file?: Blob) => {
    try {
      const r = await run();
      warnings.push(...r.warnings.map((w) => `${name}: ${w}`));
      for (const d of r.decks) files.push({ path: d.path, data: new TextEncoder().encode(d.text) });
      const budget = { left: LIMITS.maxApkgTotalBytes };
      for (const m of r.media) files.push(m.ref && file ? { path: `media/${m.name}`, data: new Uint8Array(0), size: m.ref.usize, lazy: lazyMedia(file, m.ref, m.name, budget), exactSize: () => exactSize(file, m.ref!) } : { path: `media/${m.name}`, data: m.data });
      log.push(...r.log);
      anki = { decks: (anki?.decks ?? 0) + r.decks.length, cards: (anki?.cards ?? 0) + r.decks.reduce((a, d) => a + d.cards, 0), media: (anki?.media ?? 0) + r.media.length, reviews: (anki?.reviews ?? 0) + r.log.length };
    } catch (e) {
      failures.push({ name, code: (e as { code?: string }).code ?? 'corrupt', message: errMsg(e) });
      warnings.push(`${name}: ${errMsg(e)}`);
    }
  };
  for (const f of incoming) {
    // un nombre largo no ASCII hace lanzar a normalizePath: se avisa y se sigue con el resto
    let ext: string;
    try {
      ext = extname(f.name);
    } catch {
      warnings.push(t('import.rel_ruta_no_permitida_omitido', { rel: f.name }));
      continue;
    }
    // Paquete de Anki: se lee por trozos (el archivo no se carga entero ni se limita a maxFileBytes)
    if (f.file && opts.apkgFile) {
      const e0 = ext;
      if (e0 === 'apkg' || e0 === 'colpkg' || ((e0 === 'zip' || e0 === '') && (await ankiFile(f.file)))) {
        await addApkg(f.name, () => opts.apkgFile!(f.file!, f.name), f.file);
        continue;
      }
    }
    // Prompt 11: binario grande suelto → sin leerlo (se escribe por trozos al aplicar)
    if (f.file && f.file.size >= STREAM_FROM && STREAMABLE.test(ext)) {
      let rel = f.relativePath || f.name;
      if (stripRoot && f.relativePath) rel = f.relativePath.split('/').slice(1).join('/');
      if (/(^|\/)(\.DS_Store|\.obsidian|\.trash)(\/|$)/.test(rel)) continue;
      try {
        files.push({ path: placeLoose(rel, new Uint8Array()), data: new Uint8Array(), blob: f.file });
      } catch {
        warnings.push(t('import.rel_ruta_no_permitida_omitido', { rel: rel }));
      }
      continue;
    }
    // un respaldo (.zip) puede pasar de maxFileBytes (su total lo limita parseZip); lo demás, no
    const isZipLike = ext === 'zip' || (ext === '' && !!f.file && new Uint8Array(await f.file.slice(0, 4).arrayBuffer()).join() === '80,75,3,4');
    const maxBytes = isZipLike ? LIMITS.maxTotalBytes : LIMITS.maxFileBytes;
    if (f.file && f.file.size > maxBytes) {
      warnings.push(t('import.name_demasiado_grande_omitido', { name: f.name }));
      continue;
    }
    const data = await f.bytes();
    if (data.length > maxBytes) {
      warnings.push(t('import.name_demasiado_grande_omitido', { name: f.name }));
      continue;
    }
    if (/^(png|jpe?g|webp|gif|pdf)$/.test(ext) && mismatch(data.subarray(0, HEAD), data.length, ext)) {
      warnings.push(t('upload.archivo_no_coincide', { name: f.name }));
      continue;
    }
    // un paquete de Anki se reconoce por su contenido aunque llegue como .zip (Archivos, descargas)
    if (ext === 'apkg' || ext === 'colpkg' || ((ext === 'zip' || ext === '') && isAnkiZip(data))) {
      if (!opts.apkg) {
        warnings.push(t('import.name_importar_apkg_no_esta_disponible', { name: f.name }));
        continue;
      }
      await addApkg(f.name, () => opts.apkg!(data, f.name));
      continue;
    }
    const zipMagic = data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04;
    // .docx/.xlsx/.apkg también son zip: solo se abren como bóveda los .zip (o sin extensión)
    if (ext === 'zip' || (ext === '' && zipMagic)) {
      try {
        const z = await parseZip(data);
        warnings.push(...z.warnings.map((w) => `${f.name}: ${w}`));
        if (z.manifest) fromVaultZip = true;
        const structured = z.manifest || z.files.some((x) => VAULT_ROOTS.some((r) => x.path.startsWith(r)));
        for (const x of z.files) files.push({ path: structured ? x.path : placeLoose(x.path, x.data), data: x.data });
      } catch {
        warnings.push(t('import.name_zip_danado_o_no_compatible', { name: f.name }));
      }
      continue;
    }
    let rel = f.relativePath || f.name;
    if (stripRoot && f.relativePath) rel = f.relativePath.split('/').slice(1).join('/');
    if (/(^|\/)(\.DS_Store|\.obsidian|\.trash)(\/|$)/.test(rel)) continue;
    try {
      files.push({ path: placeLoose(rel, data), data });
    } catch {
      warnings.push(t('import.rel_ruta_no_permitida_omitido', { rel: rel }));
    }
  }
  // también desde carpeta o archivos sueltos: diario, temporales y cachés no se importan, ni contenido Nexus sellado
  const BINARY_EXT = /\.(png|jpe?g|gif|webp|heic|heif|svg|avif|bmp|ico|mp3|m4a|wav|ogg|aac|mp4|mov|webm|pdf|docx|xlsx|pptx|zip|apkg|colpkg)$/i;
  const nexusPaths = new Set<string>();
  let hasNexusReg = false;
  for (const f of files) {
    if (f.path !== '.app/nexus.json' || f.blob || f.lazy) continue;
    try {
      const reg = JSON.parse(decodeText(f.data)) as Record<string, { files?: unknown }>;
      if (reg && typeof reg === 'object' && !Array.isArray(reg)) {
        for (const pkg of Object.values(reg)) {
          if (pkg && Array.isArray(pkg.files)) {
            hasNexusReg = true;
            for (const p of pkg.files) if (typeof p === 'string') nexusPaths.add(p);
          }
        }
      }
    } catch { /* JSON inválido */ }
  }
  const cleanFiles = files.filter((f) => {
    if (!isExportable(f.path)) return false;
    if (nexusPaths.has(f.path) || (f.path === '.app/nexus.json' && hasNexusReg)) {
      warnings.push(`${f.path}: ${NEXUS_BLOCKED_MSG}`);
      return false;
    }
    if (!f.blob && !f.lazy && !BINARY_EXT.test(f.path)) {
      const text = decodeText(f.data);
      if (tieneSello(text) || isNexusContent(text)) {
        warnings.push(`${f.path}: ${NEXUS_BLOCKED_MSG}`);
        return false;
      }
    }
    return true;
  });
  return { files: cleanFiles, warnings, fromVaultZip, log, failures, anki };
}

type ItemStatus = 'new' | 'same' | 'conflict';
export type Resolution = 'omit' | 'replace' | 'duplicate';

export interface PlanItem extends VaultFile {
  kind: Kind;
  status: ItemStatus;
  preview: string;
}

export async function buildPlan(vault: VaultAdapter, files: VaultFile[]): Promise<PlanItem[]> {
  const seen = new Map<string, VaultFile>();
  for (const f of files) seen.set(f.path, f); // si el lote repite ruta, gana el último
  const plan: PlanItem[] = [];
  // Prompt 21 · 3b: qué existe ya, con UN listado por carpeta raíz afectada en lugar de un `exists` por
  // archivo (restaurar L: 2 607 viajes al Worker). Solo las raíces que trae el lote; la respuesta es la misma.
  const roots = [...new Set([...seen.keys()].map((p) => (p.includes('/') ? p.slice(0, p.indexOf('/')) : '')))];
  const have = new Set<string>();
  for (const r of roots) {
    if (r) for (const st of await walk(vault, r)) have.add(st.path);
    else for (const st of await vault.list('')) if (st.kind === 'file') have.add(st.path);
  }
  const lower = new Set([...have].map((p) => p.toLowerCase()));
  const one = async (f: VaultFile) => {
    let status: ItemStatus = 'new';
    // solo coincide sin mayúsculas (disco sin distinción, p. ej. una carpeta en macOS): se pregunta al disco
    if (have.has(f.path) || (lower.has(f.path.toLowerCase()) && (await vault.exists(f.path)))) {
      if (f.lazy) {
        // medio de un .apkg: se produce, se compara y se suelta (nada se retiene)
        // primero el tamaño (lo sabe el descriptor): solo si coincide se descomprime para comparar la suma
        const cur = vault.hash ? await vault.hash(f.path) : null;
        const known = (await f.exactSize?.()) ?? null;
        try {
          status = cur && (known === null || cur.size === known) && cur.hash === (await blobChecksum(await f.lazy())) ? 'same' : 'conflict';
        } catch {
          status = 'conflict'; // medio ilegible: al aplicar se omitirá con aviso
        }
      } else if (f.blob) {
        // grande: tamaño y suma por trozos (sin leer ninguno de los dos entero)
        const cur = vault.hash ? await vault.hash(f.path) : null;
        status = cur && cur.size === f.blob.size && cur.hash === (await blobChecksum(f.blob)) ? 'same' : 'conflict';
      } else status = bytesEqual(await vault.read(f.path), f.data) ? 'same' : 'conflict';
    }
    const isText = /\.(md|txt|json|jsonl|csv|ics)$/i.test(f.path);
    plan.push({ ...f, kind: kindOf(f.path), status, preview: isText ? decodeText(f.data.subarray(0, 600)) : '' });
  };
  // no perezosos: concurrencia 6 (restaurar miles en serie = miles de viajes); los medios `lazy` de un .apkg
  // se descomprimen de uno en uno (memoria en iPad). El orden final lo da el sort.
  const all = [...seen.values()];
  const queue = all.filter((f) => !f.lazy);
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => { for (let f; (f = queue.shift()); ) await one(f); }));
  for (const f of all) if (f.lazy) await one(f);
  return plan.sort((a, b) => a.path.localeCompare(b.path));
}

export interface ApplyResult {
  written: string[];
  skipped: string[];
  /** Contenido previo de cada ruta escrita (null = no existía), para deshacer. */
  previous: Map<string, Uint8Array | null>;
  /** Medios ilegibles (dañados) que se omitieron al aplicar; el resto sí se importó. */
  failed?: string[];
}

export function applyPlan(
  vault: VaultAdapter,
  plan: PlanItem[],
  resolve: (item: PlanItem) => Resolution,
  opts?: BatchOptions,
): Promise<ApplyResult> {
  // toda la importación en un solo diario; Cancelar antes del diario no cambia nada
  return batch(vault, (tx) => applyPlanIn(tx, plan, resolve), opts).then(dropBroken(vault));
}

/** Medios perezosos cuya carga se hizo al confirmar el lote (ver `applyPlanIn`). */
const lazyOf = new WeakMap<ApplyResult, { target: string; item: string; added: boolean; failed: () => boolean }[]>();
/** Los que fallaron quedaron como archivo vacío: se retira (o se restaura lo previo) y se avisa en `failed`. */
const dropBroken = (vault: VaultAdapter) => async (res: ApplyResult): Promise<ApplyResult> => {
  const bad = (lazyOf.get(res) ?? []).filter((l) => l.failed());
  if (!bad.length) return res;
  await batch(vault, async (tx) => {
    for (const l of bad) {
      const prev = res.previous.get(l.target);
      if (prev === null || prev === undefined) await tx.remove(l.target);
      else await tx.write(l.target, prev);
    }
  });
  for (const l of bad) {
    res.written.splice(res.written.indexOf(l.target), 1);
    res.failed!.push(l.item);
    if (l.added) res.previous.delete(l.target);
  }
  return res;
};
async function applyPlanIn(vault: VaultAdapter, plan: PlanItem[], resolve: (item: PlanItem) => Resolution): Promise<ApplyResult> {
  const res: ApplyResult = { written: [], skipped: [], previous: new Map(), failed: [] };
  const lowWritten = new Set<string>();
  for (const item of plan) {
    if (item.status === 'same') {
      res.skipped.push(item.path);
      continue;
    }
    let target = item.path;
    if (item.status === 'conflict') {
      const r = resolve(item);
      if (r === 'omit') {
        res.skipped.push(item.path);
        continue;
      }
      if (r === 'duplicate') {
        if (!item.blob && !item.lazy && /\.(md|markdown|txt|csv|ics|json)$/i.test(item.path) && isNexusContent(decodeText(item.data))) {
          res.skipped.push(item.path);
          continue;
        }
        let n = 2;
        while (await vault.exists(withSuffix(item.path, n))) n++;
        target = withSuffix(item.path, n);
      }
    }
    // shortcut: mayúsculas distintas solo chocan en discos que no las distinguen; se pregunta al disco al escribir (no se renombra de forma preventiva)
    if (item.status === 'new' && !res.written.includes(target) && lowWritten.has(target.toLowerCase()) && (await vault.exists(target))) {
      let n = 2;
      while (await vault.exists(withSuffix(item.path, n))) n++;
      target = withSuffix(item.path, n);
    }
    lowWritten.add(target.toLowerCase());
    // `new` = no existía al planear (buildPlan ya lo comprobó): sin otra consulta al disco
    // si la ruta se escribe dos veces, lo previo es lo de antes de la primera
    const added = !res.previous.has(target);
    if (added) res.previous.set(target, target === item.path && item.status === 'new' ? null : (await vault.exists(target)) ? await vault.read(target) : null);
    const sv = vault as VaultAdapter & { writeStream?: (p: string, b: Blob) => Promise<void>; writeLazy?: (p: string, size: number, load: () => Promise<Blob>) => Promise<void> };
    if (item.lazy) {
      // un medio dañado (deflate roto, bomba) no cancela toda la importación: la carga falla en el commit del
      // lote, así que aquí se devuelve vacío y `applyPlan` retira ese archivo vacío al terminar; se avisa.
      let loadFailed = false;
      const load = async () => {
        try {
          return await item.lazy!();
        } catch (e) {
          // el tope total sí aborta la importación; un medio dañado solo se omite
          if ((e as { code?: string }).code === 'too-big') throw e;
          loadFailed = true;
          // sin escribir nada nuevo: si ya existía, el lote deja el contenido previo intacto
          const prev = res.previous.get(target);
          return prev ? new Blob([prev as BlobPart]) : new Blob([]);
        }
      };
      if (sv.writeLazy) await sv.writeLazy(target, item.size ?? 0, load);
      else {
        const b = await load();
        if (!loadFailed) {
          if (sv.writeStream) await sv.writeStream(target, b);
          else await vault.write(target, new Uint8Array(await b.arrayBuffer()));
        }
      }
      // con `Batch.writeLazy` la carga ocurre después (al confirmar): se anota el destino para revisarlo
      if (sv.writeLazy) (lazyOf.get(res) ?? lazyOf.set(res, []).get(res)!).push({ target, item: item.path, added, failed: () => loadFailed });
      else if (loadFailed) {
        if (added) res.previous.delete(target);
        res.failed!.push(item.path);
        continue;
      }
    } else if (item.blob && sv.writeStream) await sv.writeStream(target, item.blob);
    else await vault.write(target, item.blob ? new Uint8Array(await item.blob.arrayBuffer()) : item.data);
    res.written.push(target);
  }
  return res;
}

/** Deshace toda una importación: borra lo nuevo y restaura lo reemplazado. */
export function undoImport(vault: VaultAdapter, res: ApplyResult): Promise<void> {
  return batch(vault, async (tx) => {
    for (const [path, prev] of res.previous) {
      if (prev === null) await tx.remove(path);
      else await tx.write(path, prev);
    }
  });
}

/** Combina un historial importado con reviews.jsonl sin duplicar (id + ts). */
export async function mergeLog(vault: VaultAdapter, entries: LogEntry[]): Promise<number> {
  if (!entries.length) return 0;
  return appendLines(vault, '.app/reviews.jsonl', (prev) => {
    const seen = new Set<string>();
    for (const l of prev.split('\n')) {
      try {
        const e = JSON.parse(l) as LogEntry;
        seen.add(`${e.id}@${e.ts}`);
      } catch {
        /* línea vacía */
      }
    }
    return entries.filter((e) => !seen.has(`${e.id}@${e.ts}`)).map((e) => JSON.stringify(e));
  });
}

export const runApkgWorker = (bytes: Uint8Array, history = true, name = ''): Promise<ApkgResult> => runApkg({ bytes, history, name });
/** Igual, pero el Worker recibe el File (se clona sin copiarlo) y lo lee por trozos. */
export const runApkgFile = (file: Blob, history = true, name = ''): Promise<ApkgResult> => runApkg({ file, history, name });

function runApkg(msg: { bytes?: Uint8Array; file?: Blob; history: boolean; name: string }): Promise<ApkgResult> {
  return new Promise((resolve, reject) => {
    const fail = (message: string, code: string) => reject(Object.assign(new Error(message), { code }));
    let w: Worker;
    try {
      w = new Worker(new URL('./apkg.worker.ts', import.meta.url), { type: 'module' });
    } catch (e) {
      return fail(errMsg(e) || t('import.error_del_worker'), 'worker');
    }
    w.onmessage = (e: MessageEvent<{ ok: boolean; result?: ApkgResult; error?: string; code?: string }>) => {
      w.terminate();
      if (e.data.ok) resolve(e.data.result!);
      else fail(e.data.error ?? t('import.error_del_worker'), e.data.code ?? 'corrupt');
    };
    w.onerror = (e) => (w.terminate(), fail(e.message || t('import.error_del_worker'), 'worker'));
    w.onmessageerror = () => (w.terminate(), fail(t('import.error_del_worker'), 'worker'));
    try {
      w.postMessage(msg);
    } catch (e) {
      w.terminate();
      fail(errMsg(e) || t('import.error_del_worker'), 'worker');
    }
  });
}
