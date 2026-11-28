import { describe, expect, it } from 'vitest';
import { clipName, fieldToMd, safeMediaName } from '../src/io/apkg';
import { rowsToBlocks } from '../src/io/csv';
import { gather, buildPlan, applyPlan, type IncomingFile } from '../src/io/import';
import { cardIdMapOf } from '../src/io/apkgexport/sched';
import { nthImageEmbed, removeImageEmbed, rewriteImageEmbed } from '../src/md/embed';
import { parseZip, buildZip } from '../src/io/zip';
import { MemoryBackend } from '../src/vault/memory';
import { SafeVault } from '../src/vault/safe';
import { zipSync, strToU8 } from 'fflate';

describe('W3 io', () => {
  it('#68 nombres recortados por longitud codificada, con extensión', () => {
    const n = safeMediaName('ñ'.repeat(200) + '.png');
    expect(encodeURIComponent(n).length).toBeLessThanOrEqual(200);
    expect(n.endsWith('.png')).toBe(true);
    expect(encodeURIComponent(clipName('漢'.repeat(100))).length).toBeLessThanOrEqual(200);
  });
  it('#68b emoji en la posición 120 no deja sustituto suelto', () => {
    const n = safeMediaName('a'.repeat(119) + '😀.png');
    expect(() => encodeURIComponent(n)).not.toThrow();
  });
  it('#69 img con comilla simple, sin comillas y %20', () => {
    const m = new Map([['a b.jpg', 'a b.jpg']]);
    expect(fieldToMd("<img src='a b.jpg'>", m)).toBe('![[a b.jpg]]');
    expect(fieldToMd('<img src=a%20b.jpg>', m)).toBe('![[a b.jpg]]');
    expect(fieldToMd('<img class="x" src="a b.jpg" alt="q">', m)).toBe('![[a b.jpg]]');
  });
  it('#74 CSV neutraliza marcas y comentarios', () => {
    const [r] = rowsToBlocks([['q', 'a', 'x --> y\nz']], { front: 0, back: 1, type: -1, tags: 2, image: -1, header: false });
    expect(r!.block).not.toMatch(/-->.*-->/s);
    const [r2] = rowsToBlocks([['uno\nQ:: dos', 'resp\n# titulo']], { front: 0, back: 1, type: -1, tags: -1, image: -1, header: false });
    expect(r2!.block.split('\n').filter((l) => /^(Q|A)::/.test(l))).toHaveLength(2);
    expect(r2!.block).not.toMatch(/^# /m);
  });
  it('#72 oclusión mapea su primer rectángulo', () => {
    const m = cardIdMapOf([{ notes: [{ model: 'basic', io: true, src: 'abc', cards: [{ id: 7, ord: 0 }] }] } as never]);
    expect(m.get('abc:o1')).toBe(7);
  });
  it('#77 embeds dentro de código se ignoran', () => {
    const t = '```\n![[a.png]]\n```\n`![[c.png]]` ![[b.png]]';
    expect(nthImageEmbed(t, 0)!.name).toBe('b.png');
    expect(rewriteImageEmbed(t, 0, (e) => ({ ...e, w: { v: 50, unit: '%' } }))).toContain('![[b.png|50%]]');
    expect(removeImageEmbed(t, 0)).toContain('![[a.png]]');
    expect(removeImageEmbed(t, 0)).not.toContain('b.png');
  });
  it('#66 manifest sin counts no lanza', async () => {
    const z = zipSync({ 'manifest.json': strToU8(JSON.stringify({ format: 'engrama-vault', formatVersion: 1 })), 'notes/a.md': strToU8('hi') });
    const r = await parseZip(z);
    expect(r.files.map((f) => f.path)).toEqual(['notes/a.md']);
    expect((await parseZip(await buildZip([{ path: 'notes/a.md', data: strToU8('x') }], '1'))).files).toHaveLength(1);
  });
  it('#14 nombre largo no ASCII no cancela la importación', async () => {
    const mk = (name: string): IncomingFile => ({ name, bytes: async () => strToU8('# hola') });
    const g = await gather([mk('漢'.repeat(60) + '.md'), mk('ok.md')]);
    expect(g.files.map((f) => f.path)).toContain('notes/ok.md');
    expect(g.warnings.length).toBeGreaterThan(0);
  });
  it('#15 un medio perezoso dañado se omite sin revertir el resto', async () => {
    const vault = new SafeVault(new MemoryBackend());
    const files = [
      { path: 'media/bad.png', data: new Uint8Array(0), size: 3, lazy: async () => { throw new Error('deflate'); } },
      { path: 'notes/n.md', data: strToU8('x') },
    ];
    const plan = await buildPlan(vault, files);
    const res = await applyPlan(vault, plan, () => 'replace');
    expect(res.written).toEqual(['notes/n.md']);
    expect(res.failed).toEqual(['media/bad.png']);
  });
  it('#15b el medio ilegible no deja archivo; reemplazar conserva el bueno', async () => {
    const mem = new MemoryBackend();
    const vault = new SafeVault(mem);
    await vault.write('media/bad.png', strToU8('bueno'));
    const bad = { path: 'media/bad.png', data: new Uint8Array(0), size: 3, lazy: async () => { throw new Error('deflate'); } };
    const plan = await buildPlan(vault, [bad]);
    const res = await applyPlan(vault, plan, () => 'replace');
    expect(res.failed).toEqual(['media/bad.png']);
    expect(new TextDecoder().decode(await vault.read('media/bad.png'))).toBe('bueno');
    const v2 = new SafeVault(new MemoryBackend());
    await applyPlan(v2, await buildPlan(v2, [bad]), () => 'replace');
    expect(await v2.exists('media/bad.png')).toBe(false);
  });
  it('#15c too-big sigue abortando la importación', async () => {
    const vault = new SafeVault(new MemoryBackend());
    const big = { path: 'media/big.png', data: new Uint8Array(0), size: 3, lazy: async () => { throw Object.assign(new Error('grande'), { code: 'too-big' }); } };
    await expect(applyPlan(vault, await buildPlan(vault, [big]), () => 'replace')).rejects.toThrow('grande');
    expect(await vault.exists('media/big.png')).toBe(false);
  });
});
