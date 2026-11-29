// Crear una nota nueva (pantalla Notas, Bandeja y Asistente): ruta libre (nunca sobrescribe: « (2)») y texto, en un solo sitio.
import { type Frontmatter, parseFrontmatter, stringifyFrontmatter } from '../lib/frontmatter';
import type { VaultAdapter } from '../vault/types';
import { type DiagramKind, newDiagramNote } from './diagramtype';
import { batch } from '../vault/safe';
import { walk } from '../vault/util';
import { FOLDER_MARK, listFolders, listNotes, newNoteText, notePath, reservedFolderName, safeSegment } from './model';

export interface NewNote {
  materia: string;
  tema: string;
  titulo: string;
  kind?: 'nota' | DiagramKind;
  template?: string;
  tags?: string[];
  /** cuerpo propio: sustituye al de la plantilla (la fuente del diagrama, si es de diagrama) */
  texto?: string;
  /** claves extra del frontmatter (p. ej. `origen: 'ia'`) */
  extra?: Frontmatter;
}

/** Primera ruta libre para el título (« (2)», « (3)»…). `exists` permite reservar rutas aún no escritas. */
export async function freePath(exists: (p: string) => Promise<boolean>, materia: string, tema: string, title: string): Promise<string> {
  let path = notePath(materia, tema, title);
  for (let i = 2; await exists(path); i++) path = notePath(materia, tema, `${title} (${i})`);
  return path;
}

/** Texto completo del archivo nuevo, sin escribir. */
export function noteFileText(n: NewNote, now = new Date()): string {
  const title = n.titulo.trim(), kind = n.kind ?? 'nota';
  const base = kind === 'nota' ? newNoteText(n.materia, n.tema, title, n.template, n.tags ?? [], now) : newDiagramNote(kind, n.materia, n.tema, title, now);
  if (n.texto === undefined && !n.extra) return base;
  const d = parseFrontmatter(base);
  return stringifyFrontmatter({ ...d.data, ...n.extra }, n.texto ?? d.body);
}

/** Ruta y texto de la nota nueva, sin escribir (vista previa). */
export async function planNote(exists: (p: string) => Promise<boolean>, n: NewNote, now = new Date()): Promise<{ path: string; text: string }> {
  return { path: await freePath(exists, n.materia, n.tema, n.titulo), text: noteFileText(n, now) };
}

/** Crea la nota; nunca pisa una existente. Devuelve la ruta. */
export async function createNote(vault: VaultAdapter, n: NewNote, now = new Date()): Promise<string> {
  const { path, text } = await planNote((p) => vault.exists(p), n, now);
  await vault.write(path, text);
  return path;
}

/** Crea una carpeta (materia o, con `tema`, subcarpeta) sin notas: un `.carpeta` vacío. Errores: `vacio`, `reservado`, `existe`. */
export async function createFolder(vault: VaultAdapter, materia: string, tema = ''): Promise<string> {
  const m = safeSegment(materia), tm = safeSegment(tema);
  if (!m || (tema.trim() && !tm)) throw new Error('vacio');
  if (reservedFolderName(m) || reservedFolderName(tm)) throw new Error('reservado');
  const key = (m + (tm ? `/${tm}` : '')).toLowerCase();
  const have = [...(await listFolders(vault)), ...(await listNotes(vault)).filter((n) => n.structured).map((n) => (n.tema ? `${n.materia}/${n.tema}` : n.materia))];
  if (have.some((f) => f.toLowerCase() === key || (!tm && f.toLowerCase().startsWith(key + '/')))) throw new Error('existe');
  const path = `notes/${m}${tm ? `/${tm}` : ''}`;
  await vault.write(`${path}/${FOLDER_MARK}`, '');
  return path;
}

/** Borra una carpeta que solo tiene marcadores (nunca notas: si hay otro archivo, falla sin tocar nada). */
export async function removeEmptyFolder(vault: VaultAdapter, folder: string): Promise<void> {
  const dir = `notes/${folder}`;
  const files = await walk(vault, dir);
  if (files.some((f) => !f.path.endsWith(`/${FOLDER_MARK}`))) throw new Error('no vacia');
  await batch(vault, async (tx) => { for (const f of files) await tx.remove(f.path); });
  for (const d of [...new Set(files.map((f) => f.path.slice(0, f.path.lastIndexOf('/'))))].sort((a, b) => b.length - a.length)) await vault.remove(d).catch(() => {});
}
