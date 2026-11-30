/** Renombrar una nota = mover con otro nombre (un solo lote `vault.batch`, con deshacer). Sin UI. */
import type { Undo } from '../data/move';
import type { VaultAdapter } from '../vault/types';
import { DAILY, reservedFolderName, safeSegment } from './model';
import { moveNotes } from './move';

export type TitleError = 'vacio' | 'caracteres' | 'largo' | 'reservado';
export type RenameError = TitleError | 'existe' | 'no_permitido' | 'error';

export function validateTitle(title: string): { ok: true; title: string } | { ok: false; reason: TitleError } {
  const t = title.trim();
  if (!t) return { ok: false, reason: 'vacio' };
  // eslint-disable-next-line no-control-regex
  if (/[\\/:*?"<>|#^[\]\u0000-\u001f\u007f]/.test(t) || t.startsWith('.')) return { ok: false, reason: 'caracteres' };
  if ([...t].length > 120) return { ok: false, reason: 'largo' };
  const s = safeSegment(t);
  if (!s) return { ok: false, reason: 'vacio' };
  if (reservedFolderName(s)) return { ok: false, reason: 'reservado' };
  return { ok: true, title: s };
}

const nfc = (s: string) => s.normalize('NFC').toLowerCase();

export async function renameNote(vault: VaultAdapter, path: string, newTitle: string): Promise<{ ok: true; newPath: string; undo: Undo; updated: number; ambiguous: number } | { ok: false; reason: RenameError; detail?: string }> {
  const v = validateTitle(newTitle);
  if (!v.ok) return v;
  if (!path.startsWith('notes/') || !path.endsWith('.md') || path.startsWith(`notes/${DAILY}/`) || path === 'notes/Tareas.md' || path.startsWith('notes/Stickies/')) return { ok: false, reason: 'no_permitido' };
  const dir = path.slice(0, path.lastIndexOf('/'));
  const old = path.slice(dir.length + 1);
  const name = `${v.title}.md`;
  if (dir === 'notes' ? /^(tareas|stickies)$/i.test(v.title) : false) return { ok: false, reason: 'no_permitido' };
  if (name === old) return { ok: true, newPath: path, undo: [], updated: 0, ambiguous: 0 };
  try {
    if ((await vault.list(dir)).some((e) => e.name !== old && nfc(e.name) === nfc(name))) return { ok: false, reason: 'existe' };
    const r = await moveNotes(vault, [path], dir === 'notes' ? '' : dir.slice(6), 'rename', new Map([[path, name]]));
    return { ok: true, newPath: `${dir}/${name}`, undo: r.undo, updated: r.updated, ambiguous: r.ambiguous };
  } catch (e) {
    return { ok: false, reason: 'error', detail: e instanceof Error ? e.message : String(e) };
  }
}
