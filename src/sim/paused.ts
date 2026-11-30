/**
 * Simulacros a medias «en espera». `.app/exam-current.json` es el intento activo (el que abre «Continuar»);
 * al empezar otro, el activo NO se descarta: pasa a `.app/exam-paused/<id>.json` y la pantalla de Simulacros
 * los lista todos. Primero se escribe la copia y luego se quita el original: si la app se cierra a medias, el
 * intento queda en un sitio o en los dos (un duplicado con el mismo id del activo no se lista).
 */
import type { VaultAdapter } from '../vault/types';
import { readTextOr, walk } from '../vault/util';

export const CURRENT = '.app/exam-current.json';
export const PAUSED = '.app/exam-paused';

/** Lo mínimo que necesita este módulo de un intento (el tipo completo vive en la pantalla). */
export interface Run { id: string; title: string; startedAt?: number; finishedAt?: number; answers?: Record<string, unknown>; qs?: unknown[] }
export interface PausedRun { path: string; run: Run }

/** Lee un intento; un archivo dañado o sin `id` cuenta como «no hay». */
export function parseRun(text: string): Run | null {
  try {
    const r = JSON.parse(text || 'null') as Run | null;
    return r && typeof r === 'object' && typeof r.id === 'string' && r.id ? r : null;
  } catch {
    return null;
  }
}

const pausedPath = (id: string) => `${PAUSED}/${id.replace(/[^\w-]/g, '_')}.json`;
const open = (r: Run | null): r is Run => !!r && !r.finishedAt;

/** Pasa el intento activo (si está sin terminar) a «en espera». Devuelve el que quedó en espera. */
export async function pauseCurrent(vault: VaultAdapter): Promise<Run | null> {
  const text = await readTextOr(vault, CURRENT, 'null');
  const cur = parseRun(text);
  if (!open(cur)) return null;
  await vault.write(pausedPath(cur.id), text);
  await vault.remove(CURRENT);
  return cur;
}

/** Los intentos en espera, el más reciente primero. `exceptId`: el activo (una copia suya, tras un corte, no se lista). */
export async function listPaused(vault: VaultAdapter, exceptId?: string): Promise<PausedRun[]> {
  const out: PausedRun[] = [];
  for (const f of await walk(vault, PAUSED)) {
    if (!f.path.endsWith('.json')) continue;
    const run = parseRun(await readTextOr(vault, f.path, ''));
    if (open(run) && run.id !== exceptId) out.push({ path: f.path, run });
  }
  return out.sort((a, b) => (b.run.startedAt ?? 0) - (a.run.startedAt ?? 0));
}

/** Vuelve activo uno en espera (el activo actual, si lo hay, pasa a espera). `null` si el archivo no sirve. */
export async function resumePaused(vault: VaultAdapter, path: string): Promise<Run | null> {
  const text = await readTextOr(vault, path, '');
  const run = parseRun(text);
  if (!open(run)) return null;
  const cur = parseRun(await readTextOr(vault, CURRENT, 'null'));
  const same = open(cur) && cur.id === run.id; // copia sobrante de un corte: el activo es el más nuevo
  if (open(cur) && !same) await pauseCurrent(vault);
  if (!same) await vault.write(CURRENT, text);
  await vault.remove(path);
  return run;
}

/** Descarta uno en espera (solo si sigue en la carpeta de espera). */
export async function discardPaused(vault: VaultAdapter, path: string): Promise<void> {
  if (path.startsWith(`${PAUSED}/`) && (await vault.exists(path))) await vault.remove(path);
}
