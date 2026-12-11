/**
 * Mover notas `.md` entre materias, temas y subcarpetas (Prompt 6 · A2).
 *
 * Se mueve el archivo (SafeVault) y se reparan las referencias por RUTA; las que van por título
 * (`[[Título]]`) o por `id:` siguen resolviendo solas:
 *   - `[[Materia/Tema/Nota]]`, `[[notes/…]]` y `[texto](notes/….md)` en otras notas;
 *   - `<!-- src: notes/….md#pN -->` de las tarjetas;
 *   - `engrama://note/<ruta>` del calendario (los de `id` no cambian);
 *   - el historial de versiones `.app/history/<ruta>/` viaja con la nota.
 * Imágenes y dibujos viven en `media/` y no se mueven. La papelera no se toca.
 * Devuelve un registro para deshacer (el mismo formato que mover mazos).
 */
import { parseFrontmatter, setKeys } from '../lib/frontmatter';
import { fromICS, toICS } from '../lib/ics';
import { makeUri, parseUri } from '../lib/links';
import { rewriteSpaces, type Undo } from '../data/move';
import { withSuffix } from '../vault/paths';
import { batch } from '../vault/safe';
import type { VaultAdapter } from '../vault/types';
import { isPlanCal } from '../lib/calendar-edit';
import { readTextOr, walk } from '../vault/util';
import { DAILY, FOLDER_MARK, noteMeta } from './model';
import { noteStore } from './store';
import { noteTexts } from './textcache';
import { isNexusContent } from '../lib/guard';

export type NoteClash = 'rename' | 'replace';
const HISTORY = '.app/history';
const TRASH = '.app/trash';
const CAL = 'calendar/estudio.ics';
const BOOKMARKS = '.app/bookmarks.json';
type MoveResult = { undo: Undo; moved: [string, string][]; updated: number; ambiguous: number };

/** Carpeta de destino: '' = raíz de notes/ («Sin clasificar»). */
export const noteDir = (dest: string) => (dest ? `notes/${dest}` : 'notes');

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const noExt = (p: string) => p.replace(/\.md$/, '');

/** Carpetas de notas existentes como destino (materias, temas y subcarpetas; sin el Diario). */
export function noteFolders(paths: string[], extra: string[] = []): string[] {
  const out = new Set<string>(extra);
  for (const p of paths) {
    const parts = p.split('/').slice(1, -1);
    for (let i = 1; i <= parts.length; i++) out.add(parts.slice(0, i).join('/'));
  }
  out.delete(DAILY);
  return [...out].filter((f) => !f.startsWith(DAILY + '/')).sort((a, b) => a.localeCompare(b, 'es'));
}

/** Reescribe en un texto las referencias por ruta de `from` a `to` (rutas completas `notes/….md`). */
export function rewriteNoteRefs(text: string, from: string, to: string): string {
  const a = noExt(from), b = noExt(to);
  const a2 = a.replace(/^notes\//, ''), b2 = b.replace(/^notes\//, '');
  // `[[Título]]` (sin carpeta) lo resuelve el título, no la ruta: no se reescribe (si no, `[[Nota]]`
  // pasaría a `[[Materia/Nota]]`, que el resolvedor no encuentra). Solo las formas con carpeta.
  const alt = a2.includes('/') ? `|${esc(a2)}` : '';
  return text
    // [[notes/M/T/N]] · [[M/T/N]] · con .md, #ancla o |alias
    .replace(new RegExp(`(\\[\\[)(${esc(a)}${alt})(\\.md)?(?=[\\]#|])`, 'g'), (_m, o: string, p: string, md = '') => `${o}${p === a ? b : b2}${md}`)
    // [texto](notes/M/T/N.md) (también codificado con %20)
    .replace(new RegExp(`(\\]\\()(${esc(from)}|${esc(encodeURI(from))})(?=[)#])`, 'g'), (_m, o: string, p: string) => `${o}${p === from ? to : encodeURI(to)}`)
    // <!-- src: notes/M/T/N.md#p3 -->
    .replace(new RegExp(`(<!--\\s*src:\\s*)${esc(from)}(?=[#\\s])`, 'g'), `$1${to}`);
}

const nfc = (s: string) => s.normalize('NFC').toLowerCase();
const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/, '');

/** Aplica `fn` solo fuera de fences (``` y ~~~, también ```mapa/```flujo/```mermaid) y de código en línea. */
function outsideCode(text: string, fn: (s: string) => string): string {
  if (!text.includes('`') && !text.includes('~~~')) return fn(text);
  // split con 2 grupos: [texto, código, comillas, texto, …]
  const inline = (s: string) => s.split(/((`+)[^\n]*?\2)/).map((x, i) => (i % 3 === 0 ? fn(x) : i % 3 === 1 ? x : '')).join('');
  const out: string[] = [];
  let fence: { ch: string; n: number } | null = null, buf: string[] = [];
  const flush = () => { if (buf.length) out.push(inline(buf.join('\n'))); buf = []; };
  for (const line of text.split('\n')) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      out.push(line);
      if (m && m[1]![0] === fence.ch && m[1]!.length >= fence.n && /^ {0,3}[`~]+\s*$/.test(line)) fence = null;
    } else if (m) {
      flush();
      fence = { ch: m[1]![0]!, n: m[1]!.length };
      out.push(line);
    } else buf.push(line);
  }
  flush();
  return out.join('\n');
}

/**
 * Lo mismo que aplicar `rewriteNoteRefs` por cada movida (en orden), en UNA pasada por forma: una sola
 * expresión con todos los orígenes y un mapa al destino (Prompt 21 · 3b, cuello #8: antes 3 RegExp
 * nuevas por movida y por archivo, ~606 000 al mover 100 notas). Si dos movidas comparten la misma
 * clave, gana la primera, como en la reducción en orden. Se compila una vez por lote (`refsRewriter`).
 *
 * Renombrado (el nombre base cambia): además `[[Viejo]]`, `[[Viejo|alias]]`, `[[Viejo#ancla]]`, `![[Viejo]]`
 * y `[[Viejo.md]]` pasan al título nuevo (sin mayúsculas ni NFC), SOLO si `dupTitles` no contiene el viejo
 * (título repetido = ambiguo: no se toca y se cuenta en `stats.ambiguous`). Solo cambio de carpeta: igual que antes.
 * Nunca reescribe dentro de código.
 */
export function refsRewriter(moved: [string, string][], dupTitles?: ReadonlySet<string>, stats?: { ambiguous: number }): (text: string) => string {
  if (!moved.length) return (t) => t;
  const wiki = new Map<string, string>(), link = new Map<string, string>(), src = new Map<string, string>(), title = new Map<string, string>();
  const put = (m: Map<string, string>, k: string, v: string) => void (m.has(k) || m.set(k, v));
  for (const [from, to] of moved) {
    const a = noExt(from), b = noExt(to);
    const a2 = a.replace(/^notes\//, ''), b2 = b.replace(/^notes\//, '');
    put(wiki, a, b);
    if (a2.includes('/')) put(wiki, a2, b2); // `[[Título]]` sin carpeta solo cambia si se renombra (más abajo)
    put(link, from, to);
    put(link, encodeURI(from), encodeURI(to));
    put(src, from, to);
    const ot = baseOf(from), nt = baseOf(to);
    if (ot !== nt) put(title, nfc(ot), nt);
  }
  // alternativas de la más larga a la más corta: con el mismo prefijo, la más específica primero
  const alt = (m: Map<string, string>) => [...m.keys()].sort((x, y) => y.length - x.length).map(esc).join('|');
  const reWiki = new RegExp(`(\\[\\[)(${alt(wiki)})(\\.md)?(?=[\\]#|])`, 'g');
  const reLink = new RegExp(`(\\]\\()(${alt(link)})(?=[)#])`, 'g');
  const reSrc = new RegExp(`(<!--\\s*src:\\s*)(${alt(src)})(?=[#\\s])`, 'g');
  const reTitle = /(\[\[)([^\]#|\n/]+?)(\.md)?(?=[\]#|])/g;
  const dups = new Set<string>();
  for (const k of [...title.keys()]) if (dupTitles?.has(k)) (dups.add(k), title.delete(k));
  for (const [from, to] of moved) if (baseOf(from) !== baseOf(to) && dupTitles?.has(nfc(baseOf(from)))) dups.add(nfc(baseOf(from)));
  const one = (t0: string) => {
    let t = t0;
    if (t.includes('[[')) t = t.replace(reWiki, (_m, o: string, p: string, md = '') => `${o}${wiki.get(p)}${md}`);
    if (t.includes('](')) t = t.replace(reLink, (_m, o: string, p: string) => `${o}${link.get(p)}`);
    if (t.includes('src:')) t = t.replace(reSrc, (_m, o: string, p: string) => `${o}${src.get(p)}`);
    if ((title.size || dups.size) && t.includes('[[')) {
      t = t.replace(reTitle, (m, o: string, p: string, md = '') => {
        const k = nfc(p.trim());
        const hit = title.get(k);
        if (hit !== undefined) return `${o}${hit}${md}`;
        if (stats && dups.has(k)) stats.ambiguous++;
        return m;
      });
    }
    return t;
  };
  return (text) => (text.includes('`') || text.includes('~~~') ? outsideCode(text, one) : one(text));
}

async function write(vault: VaultAdapter, log: Undo, path: string, text: string) {
  const before = (await vault.exists(path)) ? await readTextOr(vault, path, '') : null;
  if (before === text) return;
  await vault.write(path, text); // se anota después: una escritura (atómica) que falla no cambió nada
  log.push({ kind: 'write', path, before });
}
async function move(vault: VaultAdapter, log: Undo, from: string, to: string) {
  await vault.move(from, to);
  log.push({ kind: 'move', from, to });
}

/**
 * Mueve notas a `dest` (relativo a `notes/`, p. ej. `Cardiología/ECG`). Con nombre repetido:
 * `rename` → «Nota (2).md»; `replace` → la existente va a la papelera (se puede restaurar).
 * `rel` conserva subcarpetas al mover un tema entero (ruta relativa por nota).
 */
export async function moveNotes(vault: VaultAdapter, paths: string[], dest: string, clash: NoteClash = 'rename', rel?: Map<string, string>, log: Undo = [], open?: OpenRewrite[]): Promise<MoveResult> {
  const mine = open ?? [];
  const r = await batch(vault, (tx) => moveNotesIn(tx, paths, dest, clash, rel, log, mine)); // un solo diario para todo el movimiento
  if (!open) await syncOpen(vault, mine); // el lote ya confirmó (si se revierte, el editor no se toca)
  return r;
}
/** Reescritura de una nota abierta en un editor, para aplicarla en memoria cuando el lote confirme. */
export interface OpenRewrite { path: string; base: string; next: string; rewrite: (t: string) => string }
export async function syncOpen(vault: VaultAdapter, list: OpenRewrite[]) {
  for (const o of list) {
    const now = noteStore.peek(o.path);
    if (now === null) continue;
    // lo tecleado mientras corría el lote no se pisa: los enlaces se reescriben sobre el texto actual
    noteStore.set(vault, o.path, now === o.base ? o.next : o.rewrite(now));
    await noteStore.flush(o.path);
  }
}
async function moveNotesIn(vault: VaultAdapter, paths: string[], dest: string, clash: NoteClash, rel: Map<string, string> | undefined, log: Undo, openList: OpenRewrite[]): Promise<MoveResult> {
  const moved: [string, string][] = [];
  const now = Date.now();
  for (const from of paths) {
    let to = `${noteDir(dest)}/${rel?.get(from) ?? from.split('/').pop()}`;
    if (to === from) continue;
    // solo cambia mayúsculas: en FS sin distinción, `exists(to)` es la propia nota; choca solo si
    // la carpeta tiene de verdad otro archivo con ese nombre exacto, y se mueve vía un temporal
    const caseOnly = to.toLowerCase() === from.toLowerCase();
    const name = to.split('/').pop();
    if (caseOnly ? (await vault.list(to.slice(0, to.lastIndexOf('/')))).some((e) => e.name === name) : await vault.exists(to)) {
      if (clash === 'replace') await move(vault, log, to, `${TRASH}/${now}/${to}`);
      else {
        let n = 2;
        while (await vault.exists(withSuffix(to, n))) n++;
        to = withSuffix(to, n);
      }
    }
    if (caseOnly && to.toLowerCase() === from.toLowerCase()) {
      const tmp = `${from}.${now}.mv`;
      await move(vault, log, from, tmp);
      await move(vault, log, tmp, to);
    } else await move(vault, log, from, to);
    // materia/tema del frontmatter, solo si la nota ya los tenía (cambio perezoso)
    const m = noteMeta(to);
    const text = await readTextOr(vault, to, '');
    const doc = parseFrontmatter(text);
    const depth = to.split('/').length - 1;
    if (doc.hasFrontmatter && depth <= 3 && m.materia !== DAILY && ('materia' in doc.data || 'tema' in doc.data)) {
      // Prompt 12: se escriben solo si tienen valor («Sin clasificar» o «Sin tema» los quitan)
      // solo esas dos líneas (setKeys): lo demás del frontmatter del usuario no se reescribe
      const patch = {
        materia: m.structured && m.materia ? m.materia : undefined,
        tema: m.structured && m.tema ? m.tema : undefined,
        ...(isNexusContent(text) ? { origen: 'nexus' } : {}),
      };
      await write(vault, log, to, setKeys(text, patch));
    }
    for (const h of await walk(vault, `${HISTORY}/${from}`)) await move(vault, log, h.path, `${HISTORY}/${to}/${h.path.slice(`${HISTORY}/${from}/`.length)}`);
    moved.push([from, to]);
  }
  if (!moved.length) return { undo: log, moved, updated: 0, ambiguous: 0 };
  // referencias por ruta en notas y mazos (una expresión por forma para todo el lote)
  const md = (await walk(vault, 'notes')).filter((f) => f.path.endsWith('.md'));
  // títulos repetidos ANTES del movimiento (ambiguos: `[[Título]]` no se reescribe al renombrar)
  const back = new Map(moved.map(([a, b]) => [b, a]));
  const count = new Map<string, number>();
  for (const f of md) { const k = nfc(baseOf(back.get(f.path) ?? f.path)); count.set(k, (count.get(k) ?? 0) + 1); }
  const dup = new Set([...count].filter(([, n]) => n > 1).map(([k]) => k));
  const stats = { ambiguous: 0 };
  const rewrite = refsRewriter(moved, dup, stats);
  // Prompt 21 · 6: las notas salen de la caché por firma (`textcache.ts`); lo movido o reescrito en este
  // lote tiene otra ruta o fecha y se lee del lote. Lectura estricta: un fallo aborta el movimiento.
  const known = await noteTexts(vault, md, true);
  let updated = 0;
  for (const f of [...md, ...(await walk(vault, 'decks'))]) {
    if (!f.path.endsWith('.md')) continue;
    // abierta en un editor: el texto en memoria manda (puede llevar un guardado pendiente que pisaría el disco)
    const open = noteStore.peek(f.path);
    const t = open ?? known.get(f.path) ?? (await readTextOr(vault, f.path, ''));
    const next = rewrite(t);
    if (next !== t) {
      await write(vault, log, f.path, next);
      if (open !== null) openList.push({ path: f.path, base: t, next, rewrite });
      updated++;
    }
  }
  // calendario: vínculos por ruta (los de id siguen valiendo)
  for (const calPath of [CAL, ...(await walk(vault, 'calendar')).map((f) => f.path).filter((x) => x !== CAL && isPlanCal(x))]) {
    const ics = await readTextOr(vault, calPath, '');
    if (!ics) continue;
    const blocks = fromICS(ics);
    let touched = false;
    for (const b of blocks) {
      b.links = b.links?.map((u) => {
        const p = parseUri(u);
        const hit = p?.kind === 'note' && moved.find(([a, b]) => a === p.key || noExt(a) === p.key || noExt(a).replace(/^notes\//, '') === p.key || (baseOf(a) !== baseOf(b) && !dup.has(nfc(baseOf(a))) && nfc(p.key.replace(/\.md$/, '').trim()) === nfc(baseOf(a))));
        if (!hit) return u;
        touched = true;
        return makeUri('note', hit[1]);
      });
      if (!b.links?.length) delete b.links;
    }
    if (touched) await write(vault, log, calPath, toICS(blocks));
  }
  // paneles de nota del lienzo (`ruta` o `ruta#fragmento`)
  await rewriteSpaces(vault, log, (type, arg) => {
    if (type !== 'nota') return arg;
    const [p, ...frag] = arg.split('#');
    const hit = moved.find(([a]) => a === p);
    return hit ? [hit[1], ...frag].join('#') : arg;
  });
  // marcadores (`.app/bookmarks.json`, lista de rutas) en el mismo lote
  const bm = await readTextOr(vault, BOOKMARKS, '');
  if (bm) {
    try {
      const list = JSON.parse(bm) as unknown;
      if (Array.isArray(list)) {
        const map = new Map(moved);
        const next = JSON.stringify(list.map((x) => (typeof x === 'string' ? (map.get(x) ?? x) : x)));
        if (next !== JSON.stringify(list)) await write(vault, log, BOOKMARKS, next);
      }
    } catch { /* marcadores ilegibles: no se tocan */ }
  }
  return { undo: log, moved, updated, ambiguous: stats.ambiguous };
}

/** Un tema (o una subcarpeta) entero a otra materia o carpeta: `Cardiología/ECG` → `Urgencias`. */
export async function moveNoteFolder(vault: VaultAdapter, folder: string, destParent: string, clash: NoteClash = 'rename', log: Undo = [], outer?: OpenRewrite[]): Promise<MoveResult> {
  const open = outer ?? [];
  const r = await batch(vault, (tx) => moveNoteFolderIn(tx, folder, destParent, clash, log, open));
  if (!outer) await syncOpen(vault, open); // con `outer`, quien llama lo aplica tras confirmar su lote
  return r;
}
async function moveNoteFolderIn(vault: VaultAdapter, folder: string, destParent: string, clash: NoteClash, log: Undo, open: OpenRewrite[]): Promise<MoveResult> {
  const base = folder.split('/').pop()!;
  const parent = folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : '';
  if (destParent === parent || destParent === folder || destParent.startsWith(folder + '/')) return { undo: log, moved: [], updated: 0, ambiguous: 0 };
  const files = (await walk(vault, `notes/${folder}`)).filter((f) => f.path.endsWith('.md')).map((f) => f.path);
  const rel = new Map(files.map((p) => [p, p.slice(`notes/${folder}/`.length)]));
  const dest = destParent ? `${destParent}/${base}` : base;
  const r = await moveNotes(vault, files, dest, clash, rel, log, open);
  // los marcadores de carpeta vacía (`.carpeta`) viajan con ella; si el destino ya tiene uno, se quita el del origen
  for (const f of await walk(vault, `notes/${folder}`)) {
    if (!f.path.endsWith(`/${FOLDER_MARK}`)) continue;
    const to = `notes/${dest}/${f.path.slice(`notes/${folder}/`.length)}`;
    if (await vault.exists(to)) { await vault.remove(f.path); log.push({ kind: 'write', path: f.path, before: '' }); } else await move(vault, log, f.path, to);
  }
  if ((await vault.exists(`notes/${folder}`)) && !(await walk(vault, `notes/${folder}`)).length) await vault.remove(`notes/${folder}`);
  return r;
}
