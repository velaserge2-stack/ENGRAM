/**
 * Mover mazos, submazos y tarjetas (Prompt 6 · A1).
 *
 * Un mazo es `decks/<carpeta>/<archivo>.md` y sus submazos viven en `decks/<carpeta>/<nombre>/`.
 * Mover = mover esos archivos (uno a uno, por SafeVault) y reescribir lo que apunta al nombre
 * con jerarquía: los vínculos `engrama://topic/…` y `engrama://deck/<ruta>` del calendario y los
 * `temas:` de los exámenes. Los IDs `^xxxx` no cambian, así que `reviews.jsonl` y el estado FSRS
 * siguen valiendo tal cual. El frontmatter (color, new_per_day, id) viaja con el archivo.
 *
 * Cada operación devuelve un registro para deshacerla (movimientos inversos y textos previos).
 */
import { newId, noteIdOf, parseDeck } from '../cards/parse';
import { noteStore } from '../notes/store';
import { parseFrontmatter, setKeys } from '../lib/frontmatter';
import { fromICS, toICS } from '../lib/ics';
import { makeUri, parseUri } from '../lib/links';
import { withSuffix } from '../vault/paths';
import { batch } from '../vault/safe';
import type { VaultAdapter } from '../vault/types';
import { isPlanCal } from '../lib/calendar-edit';
import { readTextOr, walk } from '../vault/util';
import type { Collection, Deck } from './collection';
import { withSubdecks } from './decktrash';
import { isNexusContent, NexusBlockedError } from '../lib/guard';

type UndoOp = { kind: 'move'; from: string; to: string } | { kind: 'write'; path: string; before: string | null };
export type Undo = UndoOp[];
export type Clash = 'rename' | 'merge';

const CAL = 'calendar/estudio.ics';

/** Deshace en orden inverso. */
export function undoMove(vault: VaultAdapter, log: Undo): Promise<void> {
  return batch(vault, async (tx) => {
    for (const op of [...log].reverse()) {
      if (op.kind === 'move') await tx.move(op.to, op.from);
      else if (op.before === null) await tx.remove(op.path);
      else await tx.write(op.path, op.before);
    }
  });
}

async function write(vault: VaultAdapter, log: Undo, path: string, text: string) {
  const before = (await vault.exists(path)) ? await readTextOr(vault, path, '') : null;
  if (before === text) return;
  await vault.write(path, text); // se anota después: una escritura (atómica) que falla no cambió nada
  log.push({ kind: 'write', path, before });
}
async function remove(vault: VaultAdapter, log: Undo, path: string) {
  const before = await readTextOr(vault, path, '');
  await vault.remove(path);
  log.push({ kind: 'write', path, before });
}
async function move(vault: VaultAdapter, log: Undo, from: string, to: string) {
  await vault.move(from, to);
  log.push({ kind: 'move', from, to });
}

/** Carpetas válidas como destino de un mazo: no él mismo ni sus descendientes. */
export function canMoveTo(d: Deck, folder: string): boolean {
  return folder !== d.full && !folder.startsWith(d.full + '/');
}

/** ¿Hay ya un mazo con ese nombre en la carpeta destino? */
export function clashOf(col: Collection, d: Deck, folder: string): Deck | null {
  const full = folder ? `${folder}/${d.name}` : d.name;
  return col.decks.find((x) => x !== d && x.full === full) ?? null;
}

const fileOf = (p: string) => p.split('/').pop()!;
const dirOf = (folder: string) => (folder ? `decks/${folder}` : 'decks');

/** Renombra el prefijo de jerarquía `from` → `to` en un nombre de tema o mazo. */
function renamePrefix(s: string, from: string, to: string): string {
  return s === from ? to : s.startsWith(from + '/') ? to + s.slice(from.length) : s;
}

/**
 * Reescribe los vínculos que nombran mazos o carpetas por su jerarquía.
 * `names`: pares nombre completo viejo → nuevo; `paths`: rutas de archivo viejas → nuevas.
 */
async function rewriteDeckRefs(vault: VaultAdapter, log: Undo, names: [string, string][], paths: [string, string][]): Promise<void> {
  if (!names.length && !paths.length) return;
  const ren = (s: string) => names.reduce((acc, [a, b]) => renamePrefix(acc, a, b), s);
  for (const calPath of [CAL, ...(await walk(vault, 'calendar')).map((f) => f.path).filter((x) => x !== CAL && isPlanCal(x))]) {
    const ics = await readTextOr(vault, calPath, '');
    if (!ics) continue;
    const blocks = fromICS(ics);
    let touched = false;
    for (const b of blocks) {
      if (!b.links?.length) continue;
      b.links = b.links.map((u) => {
        const p = parseUri(u);
        if (!p) return u;
        let k = p.key;
        if (p.kind === 'topic') k = ren(k);
        else if (p.kind === 'deck') k = paths.find(([a]) => a === k)?.[1] ?? k;
        if (k === p.key) return u;
        touched = true;
        return makeUri(p.kind, k);
      });
    }
    if (touched) await write(vault, log, calPath, toICS(blocks));
  }
  for (const f of await walk(vault, 'exams')) {
    if (!f.path.endsWith('.md')) continue;
    const text = await readTextOr(vault, f.path, '');
    const doc = parseFrontmatter(text);
    if (!Array.isArray(doc.data.temas)) continue;
    const temas = doc.data.temas.map(String);
    const next = temas.map((x) => (x.startsWith('tag:') ? x : ren(x)));
    if (next.every((x, i) => x === temas[i])) continue;
    await write(vault, log, f.path, setKeys(text, { temas: next }));
  }
}

/** Paneles del lienzo (`.app/spaces/*.json`) que apuntan a un archivo o carpeta movidos. */
export async function rewriteSpaces(vault: VaultAdapter, log: Undo, fix: (type: string, arg: string) => string): Promise<void> {
  for (const f of await walk(vault, '.app/spaces')) {
    if (!f.path.endsWith('.json')) continue;
    const text = await readTextOr(vault, f.path, '');
    let sp: { panels?: { type: string; arg: string }[] };
    try { sp = JSON.parse(text) as typeof sp; } catch { continue; }
    let touched = false;
    for (const p of sp.panels ?? []) {
      const next = fix(p.type, p.arg);
      if (next !== p.arg) (p.arg = next, (touched = true));
    }
    if (touched) await write(vault, log, f.path, JSON.stringify(sp, null, 1));
  }
}

/** Copia las notas de `text` (sin frontmatter) al final del mazo `target`. */
function appendBody(target: string, text: string): string {
  const body = parseFrontmatter(text).body.trim();
  return body ? `${target.replace(/\s*$/, '')}\n\n${body}\n` : target;
}

/** Quita el bloque de una nota (su línea `^id` incluida) sin tocar el resto. */
export function removeBlock(text: string, id: string): string {
  return removeBlocks(text, [id]);
}

/** Como `removeBlock` para varias notas: un solo `parseDeck` y los bloques de abajo arriba (los índices de arriba no cambian). */
export function removeBlocks(text: string, ids: string[]): string {
  const doc = parseFrontmatter(text);
  const head = text.slice(0, text.length - doc.body.length);
  const want = new Set(ids);
  // un ID repetido en el mismo mazo: solo cae la primera copia (como antes, con `find`)
  const found = parseDeck(text).notes.filter((x) => want.delete(x.id));
  if (!found.length) return text;
  const lines = doc.body.split(/\r?\n/);
  for (const n of found.sort((a, b) => b.line - a.line)) {
    lines.splice(n.line, n.endLine - n.line + 1);
    // solo se junta el hueco que dejó el bloque (dos líneas en blanco seguidas en su sitio); el resto del texto queda tal cual
    const i = n.line;
    if (i > 0 && i < lines.length && !lines[i - 1]!.trim() && !lines[i]!.trim()) lines.splice(i, 1);
  }
  return head + lines.join(doc.body.includes('\r\n') ? '\r\n' : '\n');
}

/** Cambia el nombre visible (`deck:`) de un archivo de mazo. */
function renameDeckText(text: string, name: string): string {
  return setKeys(text, { deck: name });
}

/**
 * Mueve un mazo (con sus submazos) a `folder` ('' = nivel superior). Si allí hay otro con el
 * mismo nombre: `rename` lo deja como «Nombre (2)»; `merge` junta sus tarjetas en el existente
 * (y sus submazos en la carpeta de este).
 */
export function moveDeck(vault: VaultAdapter, col: Collection, d: Deck, folder: string, clash: Clash = 'rename', log: Undo = []): Promise<Undo> {
  return batch(vault, (tx) => moveDeckIn(tx, col, d, folder, clash, log)); // un solo diario para el mazo y sus submazos
}
async function moveDeckIn(vault: VaultAdapter, col: Collection, d: Deck, folder: string, clash: Clash, log: Undo): Promise<Undo> {
  if (!canMoveTo(d, folder) || folder === d.folder) return log;
  const subs = withSubdecks(col, d).slice(1);
  const oldSub = d.path.slice(0, -3); // la carpeta de los submazos sigue el nombre del ARCHIVO, no el `deck:` (como `withSubdecks`)
  const other = clashOf(col, d, folder);
  let name = d.name;
  let moved = other?.path ?? '';
  if (other && clash === 'merge') {
    const srcText = await readTextOr(vault, d.path, '');
    const dstText = await readTextOr(vault, other.path, '');
    if (isNexusContent(srcText) !== isNexusContent(dstText)) throw new NexusBlockedError();
    await write(vault, log, other.path, appendBody(dstText, srcText));
    await remove(vault, log, d.path);
  } else {
    let to = `${dirOf(folder)}/${fileOf(d.path)}`;
    if (other || (await vault.exists(to))) {
      const taken = new Set(col.decks.filter((x) => x.folder === folder).map((x) => x.name));
      let n = 2;
      while (taken.has(`${d.name} (${n})`) || (await vault.exists(withSuffix(to, n)))) n++;
      name = `${d.name} (${n})`;
      to = withSuffix(to, n);
      await move(vault, log, d.path, to);
      await write(vault, log, to, renameDeckText(await readTextOr(vault, to, ''), name));
    } else await move(vault, log, d.path, to);
    moved = to;
  }
  const newFull = folder ? `${folder}/${name}` : name;
  const newSub = moved.slice(0, -3);
  const paths: [string, string][] = [[d.path, moved]];
  // submazos: archivo por archivo (si ya hay uno igual en la carpeta del destino, «(2)»)
  for (const s of subs) {
    const rel = s.path.slice(oldSub.length + 1);
    let to = `${newSub}/${rel}`;
    if (await vault.exists(to)) {
      let n = 2;
      while (await vault.exists(withSuffix(to, n))) n++;
      to = withSuffix(to, n);
      await move(vault, log, s.path, to);
      await write(vault, log, to, renameDeckText(await readTextOr(vault, to, ''), `${s.name} (${n})`));
    } else await move(vault, log, s.path, to);
    paths.push([s.path, to]);
  }
  if (subs.length && (await vault.exists(oldSub)) && !(await walk(vault, oldSub)).length) await vault.remove(oldSub);
  // los submazos cuelgan de la carpeta del archivo: si difiere del nombre visible, su jerarquía también cambia
  const names: [string, string][] = [[d.full, newFull]];
  const [oldRel, newRel] = [oldSub.slice('decks/'.length), newSub.slice('decks/'.length)];
  if (subs.length && oldRel !== d.full && oldRel !== newRel) names.push([oldRel, newRel]);
  await rewriteDeckRefs(vault, log, names, paths);
  await rewriteSpaces(vault, log, spaceFix(names, paths));
  return log;
}

/** Paneles «mazo» (ruta) y «tema» (`decks/<carpeta>/`). */
const spaceFix = (names: [string, string][], paths: [string, string][]) => (type: string, arg: string) => {
  if (type === 'mazo') return paths.find(([a]) => a === arg)?.[1] ?? arg;
  if (type === 'tema' && arg.startsWith('decks/')) return `decks/${names.reduce((acc, [a, b]) => renamePrefix(acc, a, b), arg.slice(6, -1))}/`;
  return arg;
};


export type IdClash = 'skip' | 'duplicate';

/**
 * Mueve tarjetas (por nota) de su mazo a `target`. El ID `^xxxx` se conserva, así que el
 * historial y el estado FSRS siguen a la tarjeta. Si el destino ya tiene una nota con ese ID:
 * `skip` la deja donde está; `duplicate` copia la nota con un ID nuevo (sin historial) y
 * deja el original.
 */
export async function moveCards(vault: VaultAdapter, col: Collection, cids: string[], target: Deck, onClash: IdClash = 'skip'): Promise<{ undo: Undo; moved: number; skipped: number; duplicated: number }> {
  // mazos abiertos en un editor: lo pendiente se guarda ya (el disco = el documento) y, al terminar, el editor recibe el texto nuevo
  // (si no, su siguiente guardado deshace el movimiento o pierde la tarjeta)
  await Promise.all(col.decks.map((d) => noteStore.flush(d.path)));
  const texts = new Map<string, { base: string; x: string; edit: (t: string) => string }>();
  const r = await batch(vault, (tx) => moveCardsIn(tx, col, cids, target, onClash, texts)); // destino y orígenes en un solo diario: todo o nada
  for (const [p, { base, x, edit }] of texts) {
    const now = noteStore.peek(p);
    if (now === null) continue;
    // lo tecleado mientras corría el lote no se pisa: el movimiento se aplica sobre el texto actual
    noteStore.set(vault, p, now === base ? x : edit(now));
    await noteStore.flush(p);
  }
  return r;
}
async function moveCardsIn(vault: VaultAdapter, col: Collection, cids: string[], target: Deck, onClash: IdClash, texts: Map<string, { base: string; x: string; edit: (t: string) => string }>): Promise<{ undo: Undo; moved: number; skipped: number; duplicated: number }> {
  const log: Undo = [];
  const ids = [...new Set(cids.map(noteIdOf))];
  const cur = async (p: string) => noteStore.peek(p) ?? (await readTextOr(vault, p, ''));
  let dest = await cur(target.path);
  const destBase = dest;
  const adds: string[] = [];
  const destIds = new Set(parseDeck(dest).notes.map((n) => n.id));
  // también los IDs del historial y de notas con errores (como `appendCard`): un ID nuevo no hereda el FSRS de otra tarjeta
  const taken = new Set<string>([...col.byCid.keys(), ...col.log.map((e) => e.id)].map(noteIdOf));
  for (const d of col.decks) for (const n of d.notes) if (n.id) taken.add(n.id);
  const bySource = new Map<string, string[]>();
  let moved = 0, skipped = 0, duplicated = 0;
  for (const id of ids) {
    const src = col.decks.find((d) => d.notes.some((n) => n.id === id));
    if (!src || src.path === target.path) continue;
    const noteObj = src.notes.find((n) => n.id === id);
    const srcIsNexus = isNexusContent(src) || isNexusContent(noteObj);
    if (srcIsNexus && !isNexusContent(dest) && !isNexusContent(target)) throw new NexusBlockedError();
    if (destIds.has(id)) {
      if (onClash === 'skip') { skipped++; continue; }
      if (srcIsNexus) throw new NexusBlockedError();
      const raw = noteObj!.raw.replace(/\s*\^[A-Za-z0-9_-]+\s*$/, '');
      const nid = newId(taken);
      taken.add(nid);
      adds.push(`${raw.trim()} ^${nid}\n`);
      duplicated++;
      continue;
    }
    bySource.set(src.path, [...(bySource.get(src.path) ?? []), id]);
  }
  // primero se calcula todo; se escribe el DESTINO antes que los orígenes: un fallo a mitad deja
  // la tarjeta duplicada (aviso de ID repetido), nunca en ningún archivo. Y se deshace lo escrito.
  const sources: [string, string, string, string[]][] = [];
  for (const [path, list] of bySource) {
    const base = await cur(path);
    const byId = new Map<string, ReturnType<typeof parseDeck>['notes'][number]>();
    for (const x of parseDeck(base).notes) if (!byId.has(x.id)) byId.set(x.id, x);
    const gone: string[] = [];
    for (const id of list) {
      const n = byId.get(id);
      if (!n) continue;
      adds.push(`${n.raw.trim()}\n`);
      gone.push(id);
      moved++;
    }
    sources.push([path, removeBlocks(base, gone), base, gone]);
  }
  // el destino se arma una vez (antes: una concatenación completa por tarjeta)
  if (adds.length) dest = destBase.replace(/\s*$/, '') + adds.map((a) => `\n\n${a.replace(/\s*$/, '')}`).join('') + '\n';
  try {
    if (moved || duplicated) (await write(vault, log, target.path, dest), texts.set(target.path, { base: destBase, x: dest, edit: (t) => adds.reduce((a, c) => `${a.replace(/\s*$/, '')}\n\n${c}`, t) }));
    for (const [path, text, base, gone] of sources) (await write(vault, log, path, text), texts.set(path, { base, x: text, edit: (t) => removeBlocks(t, gone) }));
  } catch (e) {
    await undoMove(vault, log).catch(() => {});
    throw e;
  }
  return { undo: log, moved, skipped, duplicated };
}

/**
 * Mueve una carpeta de mazos (un «tema» sin archivo propio, p. ej. `Cardiología/`) dentro de
 * `dest`. Si existe el mazo homónimo (`Cardiología.md`), se mueve con él como un mazo más.
 */
export function moveFolder(vault: VaultAdapter, col: Collection, folder: string, dest: string, clash: Clash = 'rename', log: Undo = []): Promise<Undo> {
  return batch(vault, (tx) => moveFolderIn(tx, col, folder, dest, clash, log));
}
async function moveFolderIn(vault: VaultAdapter, col: Collection, folder: string, dest: string, clash: Clash, log: Undo): Promise<Undo> {
  const owner = col.decks.find((d) => d.full === folder);
  if (owner) return moveDeck(vault, col, owner, dest, clash, log);
  const base = folder.split('/').pop()!;
  const parent = folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : '';
  if (dest === parent || dest === folder || dest.startsWith(folder + '/')) return log;
  let target = dest ? `${dest}/${base}` : base;
  const exists = col.decks.some((d) => d.full === target || d.folder === target || d.folder.startsWith(target + '/'));
  if (exists && clash === 'rename') {
    let n = 2;
    while (col.decks.some((d) => d.full === `${target} (${n})` || d.folder === `${target} (${n})` || d.folder.startsWith(`${target} (${n})/`))) n++;
    target = `${target} (${n})`;
  }
  const paths: [string, string][] = [];
  for (const d of col.decks.filter((x) => x.folder === folder || x.folder.startsWith(folder + '/'))) {
    let to = `decks/${target}/${d.path.slice(`decks/${folder}/`.length)}`;
    if (await vault.exists(to)) {
      let n = 2;
      while (await vault.exists(withSuffix(to, n))) n++;
      to = withSuffix(to, n);
      await move(vault, log, d.path, to);
      await write(vault, log, to, renameDeckText(await readTextOr(vault, to, ''), `${d.name} (${n})`));
    } else await move(vault, log, d.path, to);
    paths.push([d.path, to]);
  }
  if ((await vault.exists(`decks/${folder}`)) && !(await walk(vault, `decks/${folder}`)).length) await vault.remove(`decks/${folder}`);
  await rewriteDeckRefs(vault, log, [[folder, target]], paths);
  await rewriteSpaces(vault, log, spaceFix([[folder, target]], paths));
  return log;
}
