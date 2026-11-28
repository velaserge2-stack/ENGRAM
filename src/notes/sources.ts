/**
 * Prompt 17 · mover bloques sin romper la cobertura: las tarjetas creadas desde un párrafo guardan
 * `<!-- src: notes/X.md#pN -->` (N = número de párrafo). Si la barra reordena párrafos, se
 * reescribe N en los mazos que lo citan (por SafeVault). Solo cambia el número; nada más del mazo.
 */
import type { VaultAdapter } from '../vault/types';
import { paraMap } from './format';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function remapSources(vault: VaultAdapter, decks: string[], path: string, oldBody: string, newBody: string): Promise<number> {
  if (!decks.length || oldBody === newBody) return 0;
  const map = paraMap(oldBody, newBody);
  const count = (b: string) => b.split(/\n\s*\n/).length;
  // si cambió el número de párrafos, los que ya no existen pierden su origen (#pN pasaría a otro párrafo)
  const shrunk = count(newBody) < count(oldBody);
  if (!shrunk && [...map].every(([a, b]) => a === b)) return 0;
  const re = new RegExp(`(<!--\\s*src:\\s*${esc(path)}#p)(\\d+)(\\s*-->)`, 'g');
  let n = 0;
  for (const d of decks) {
    let text: string;
    try { text = new TextDecoder().decode(await vault.read(d)); } catch { continue; }
    const next = text.replace(re, (all, a: string, i: string, b: string) => {
      const j = map.get(Number(i));
      // párrafo desaparecido: se deja el origen sin `#pN` (la cobertura vuelve a emparejar por contenido)
      if (j === undefined) return shrunk ? (n++, `${a.slice(0, -2)}${b}`) : all;
      return j === Number(i) ? all : (n++, `${a}${j}${b}`);
    });
    if (next !== text) await vault.write(d, next);
  }
  return n;
}
