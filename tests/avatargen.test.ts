import { describe, expect, it } from 'vitest';
import { avatarUrl, ensureAvatar, newSeed, SEED_RE } from '../src/lib/avatargen';
import { parseProfile, PROFILE_PATH, serializeProfile } from '../src/lib/profile';
import { MemoryBackend } from '../src/vault/memory';
import { SafeVault } from '../src/vault/safe';
import { readTextOr } from '../src/vault/util';

describe('avatar al azar (@oreo-design/avatar)', () => {
  it('la semilla es válida y distinta en cada llamada', async () => {
    const seeds = await Promise.all(Array.from({ length: 12 }, newSeed));
    for (const s of seeds) expect(s).toMatch(SEED_RE);
    expect(new Set(seeds).size).toBeGreaterThan(8);
  });

  it('avatarUrl da un SVG por data URL, estable por semilla; una semilla inválida da null', async () => {
    const seed = await newSeed();
    const a = await avatarUrl(seed);
    expect(a).toMatch(/^data:image\/svg\+xml,%3Csvg/);
    expect(await avatarUrl(seed)).toBe(a);
    expect(decodeURIComponent(a!)).not.toMatch(/<script|onload=|javascript:/i);
    expect(await avatarUrl('esto no es una semilla')).toBeNull();
    expect(await avatarUrl('bloom.rose-milk.zz')).toBeNull();
  });

  it('el perfil guarda y lee la semilla sin perder los demás campos ni las líneas ajenas', () => {
    const prev = '---\nnombre: Ana\nmi_clave: x\n---\nBio\n';
    const out = serializeProfile({ ...parseProfile(prev), avatar: 'nova.aurora-pink.ab12cd34' }, prev);
    const p = parseProfile(out);
    expect(p).toMatchObject({ name: 'Ana', avatar: 'nova.aurora-pink.ab12cd34', bio: 'Bio' });
    expect(out).toContain('mi_clave: x');
  });

  it('ensureAvatar escribe una vez en la primera apertura y no vuelve a cambiarlo', async () => {
    const v = new SafeVault(new MemoryBackend());
    expect(await ensureAvatar(v)).toBe(true);
    const first = parseProfile(await readTextOr(v, PROFILE_PATH, '')).avatar;
    expect(first).toMatch(SEED_RE);
    expect(await ensureAvatar(v)).toBe(false);
    expect(parseProfile(await readTextOr(v, PROFILE_PATH, '')).avatar).toBe(first);
  });

  it('con foto o emoji propios no asigna avatar; con nombre lo conserva', async () => {
    for (const own of [{ emoji: '🦊' }, { photo: 'media/.app/perfil/yo.png' }]) {
      const v = new SafeVault(new MemoryBackend());
      await v.write(PROFILE_PATH, serializeProfile({ ...parseProfile(''), ...own, name: 'Ana' }));
      expect(await ensureAvatar(v)).toBe(false);
      expect(parseProfile(await readTextOr(v, PROFILE_PATH, '')).avatar).toBe('');
    }
    const v = new SafeVault(new MemoryBackend());
    await v.write(PROFILE_PATH, serializeProfile({ ...parseProfile(''), name: 'Ana' }));
    expect(await ensureAvatar(v)).toBe(true);
    expect(parseProfile(await readTextOr(v, PROFILE_PATH, '')).name).toBe('Ana');
  });
});
