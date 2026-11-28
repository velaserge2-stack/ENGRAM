/**
 * Avatar al azar con @oreo-design/avatar (MIT): la semilla `forma.paleta.variante` se guarda una sola vez
 * en `profile/perfil.md` (`avatar:`) y el SVG se dibuja al vuelo. El paquete se carga bajo demanda (import()).
 */
import type { ShapeId } from '@oreo-design/avatar';
import type { VaultAdapter } from '../vault/types';
import { readTextOr } from '../vault/util';
import { parseProfile, PROFILE_PATH, serializeProfile } from './profile';

const lib = () => import('@oreo-design/avatar');
export const SEED_RE = /^[a-z]+\.[a-z0-9-]+\.[0-9a-f]{4,16}$/;

const pick = <T,>(a: readonly T[]): T => a[crypto.getRandomValues(new Uint32Array(1))[0]! % a.length]!;

export async function newSeed(): Promise<string> {
  const { shapes, palettes } = await lib();
  const variant = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${pick(shapes).id}.${pick(palettes).id}.${variant}`;
}

const cache = new Map<string, string>();

/** URL `data:` del SVG (se muestra con <img>, así cada avatar queda aislado); `null` si la semilla no es válida. */
export async function avatarUrl(seed: string): Promise<string | null> {
  if (!SEED_RE.test(seed)) return null;
  const hit = cache.get(seed);
  if (hit) return hit;
  try {
    const [shape, palette, variantId] = seed.split('.') as [ShapeId, string, string];
    const { createAvatar } = await lib();
    const url = 'data:image/svg+xml,' + encodeURIComponent(createAvatar({ shape, palette, variantId, size: 64 }).svg);
    cache.set(seed, url);
    return url;
  } catch {
    return null;
  }
}

/** Primera apertura: sin foto, emoji ni avatar, guarda uno al azar. Devuelve true si escribió. */
export async function ensureAvatar(vault: VaultAdapter): Promise<boolean> {
  const prev = await readTextOr(vault, PROFILE_PATH, '');
  const p = parseProfile(prev);
  if (p.avatar || p.photo || p.emoji) return false;
  await vault.write(PROFILE_PATH, serializeProfile({ ...p, avatar: await newSeed() }, prev));
  return true;
}
