import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MemoryBackend } from '../src/vault/memory';
import { SafeVault } from '../src/vault/safe';
import { buildZip } from '../src/io/zip';
import { readNexus, writeNexus, pkgStatus, installNexusPkg, removeNexusPkg, NEXUS_PATH, type NexusPkg } from '../src/lib/nexus';

describe('tests/nexus.test.ts', () => {
  let vault: SafeVault;

  beforeEach(() => {
    vault = new SafeVault(new MemoryBackend());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. readNexus, writeNexus, pkgStatus', async () => {
    // Vacío / JSON corrupto -> {}
    expect(await readNexus(vault)).toEqual({});
    await vault.write(NEXUS_PATH, 'invalid json {{{');
    expect(await readNexus(vault)).toEqual({});

    const pkg: NexusPkg = {
      id: 'cardio',
      title: 'Cardio',
      subject: 'Med',
      summary: 'Cardio notes',
      version: '1.0.0',
      sizeBytes: 100,
      url: 'https://example.com/cardio.zip',
      counts: { notes: 1, cards: 1, questions: 0, events: 0 },
    };

    expect(pkgStatus(pkg, {})).toBe('available');

    const reg = {
      cardio: { id: 'cardio', version: '1.0.0', installedAt: new Date().toISOString(), files: [] },
    };
    await writeNexus(vault, reg);
    expect(await readNexus(vault)).toEqual(reg);
    expect(pkgStatus(pkg, reg)).toBe('installed');

    const regUpdated = {
      cardio: { id: 'cardio', version: '0.9.0', installedAt: new Date().toISOString(), files: [] },
    };
    expect(pkgStatus(pkg, regUpdated)).toBe('update');
  });

  it('2. installNexusPkg: downloads, unpacks, progress, persistence', async () => {
    const pngMagic = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    const zipBytes = await buildZip([
      { path: 'decks/cardio.md', data: new TextEncoder().encode('# Mazo Cardio\nQ:: Q1\nA:: A1\n') },
      { path: 'notes/ecg.md', data: new TextEncoder().encode('# ECG Notes\n') },
      { path: 'media/ecg.png', data: pngMagic },
      { path: 'exams-bank/preguntas.json', data: new TextEncoder().encode('[]') },
      { path: 'exams/sim1.json', data: new TextEncoder().encode('{"preguntas":[]}') },
      { path: 'calendar/guardias.ics', data: new TextEncoder().encode('BEGIN:VCALENDAR\nEND:VCALENDAR') },
    ], '1.0.0');

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => zipBytes.buffer,
    });
    vi.stubGlobal('fetch', fetchMock);

    const pkg: NexusPkg = {
      id: 'cardio',
      title: 'Cardio',
      subject: 'Med',
      summary: 'Cardio package',
      version: '1.0.0',
      sizeBytes: zipBytes.length,
      url: 'https://example.com/cardio.zip',
      counts: { notes: 1, cards: 1, questions: 1, events: 1 },
    };

    const phases: string[] = [];
    const installed = await installNexusPkg(vault, pkg, {
      onProgress: (p) => {
        if (!phases.includes(p.phase)) phases.push(p.phase);
      },
    });

    expect(phases).toContain('downloading');
    expect(phases).toContain('installing');
    expect(installed.id).toBe('cardio');
    expect(installed.version).toBe('1.0.0');

    const reg = await readNexus(vault);
    expect(reg['cardio']).toBeDefined();
    expect(reg['cardio']?.version).toBe('1.0.0');
    expect(reg['cardio']?.files).toContain('decks/cardio.md');
    expect(reg['cardio']?.files).toContain('media/ecg.png');
  });

  it('3. Aborto limpio: AbortError y sin registro parcial', async () => {
    const controller = new AbortController();
    controller.abort();

    const pkg: NexusPkg = {
      id: 'cardio',
      title: 'Cardio',
      subject: 'Med',
      summary: 'Cardio package',
      version: '1.0.0',
      sizeBytes: 100,
      url: 'https://example.com/cardio.zip',
      counts: { notes: 0, cards: 0, questions: 0, events: 0 },
    };

    await expect(installNexusPkg(vault, pkg, { signal: controller.signal })).rejects.toThrow();
    const reg = await readNexus(vault);
    expect(reg['cardio']).toBeUndefined();
  });

  it('4. Actualización: versiones, archivos nuevos, eliminación de huérfanos', async () => {
    // v1.0.0 con note-v1.md y shared.md
    const zipV1 = await buildZip([
      { path: 'notes/note-v1.md', data: new TextEncoder().encode('v1') },
      { path: 'notes/shared.md', data: new TextEncoder().encode('shared') },
    ], '1.0.0');

    // v1.1.0 con note-v2.md y shared.md (sin note-v1.md)
    const zipV2 = await buildZip([
      { path: 'notes/note-v2.md', data: new TextEncoder().encode('v2') },
      { path: 'notes/shared.md', data: new TextEncoder().encode('shared updated') },
    ], '1.1.0');

    const fetchMock = vi.fn().mockImplementation(async (url: string) => ({
      ok: true,
      arrayBuffer: async () => (url.includes('v1.1.0') ? zipV2.buffer : zipV1.buffer),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const pkg: NexusPkg = {
      id: 'pkg',
      title: 'Pkg',
      subject: 'Test',
      summary: 'Test',
      version: '1.0.0',
      sizeBytes: 100,
      url: 'https://example.com/v1.0.0.zip',
      counts: { notes: 2, cards: 0, questions: 0, events: 0 },
    };

    await installNexusPkg(vault, pkg);
    expect(await vault.exists('notes/note-v1.md')).toBe(true);

    // Actualizar a v1.1.0
    pkg.version = '1.1.0';
    pkg.url = 'https://example.com/v1.1.0.zip';
    await installNexusPkg(vault, pkg);

    expect(await vault.exists('notes/note-v1.md')).toBe(false); // huérfano eliminado
    expect(await vault.exists('notes/note-v2.md')).toBe(true);
    expect(await vault.exists('notes/shared.md')).toBe(true);

    const reg = await readNexus(vault);
    expect(reg['pkg']?.version).toBe('1.1.0');
  });

  it('5. removeNexusPkg respetando archivos compartidos', async () => {
    const zipA = await buildZip([
      { path: 'notes/shared.md', data: new TextEncoder().encode('shared') },
      { path: 'notes/only-a.md', data: new TextEncoder().encode('a') },
    ], '1.0.0');

    const zipB = await buildZip([
      { path: 'notes/shared.md', data: new TextEncoder().encode('shared') },
      { path: 'notes/only-b.md', data: new TextEncoder().encode('b') },
    ], '1.0.0');

    const fetchMock = vi.fn().mockImplementation(async (url: string) => ({
      ok: true,
      arrayBuffer: async () => (url.includes('b.zip') ? zipB.buffer : zipA.buffer),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const pkgA: NexusPkg = {
      id: 'pkg-a',
      title: 'A',
      subject: 'Test',
      summary: 'A',
      version: '1.0.0',
      sizeBytes: 100,
      url: 'https://example.com/a.zip',
      counts: { notes: 2, cards: 0, questions: 0, events: 0 },
    };

    const pkgB: NexusPkg = {
      id: 'pkg-b',
      title: 'B',
      subject: 'Test',
      summary: 'B',
      version: '1.0.0',
      sizeBytes: 100,
      url: 'https://example.com/b.zip',
      counts: { notes: 2, cards: 0, questions: 0, events: 0 },
    };

    await installNexusPkg(vault, pkgA);
    await installNexusPkg(vault, pkgB);

    expect(await vault.exists('notes/only-a.md')).toBe(true);
    expect(await vault.exists('notes/only-b.md')).toBe(true);
    expect(await vault.exists('notes/shared.md')).toBe(true);

    await removeNexusPkg(vault, 'pkg-a');

    expect(await vault.exists('notes/only-a.md')).toBe(false);
    expect(await vault.exists('notes/only-b.md')).toBe(true);
    expect(await vault.exists('notes/shared.md')).toBe(true); // compartido con pkg-b

    const reg = await readNexus(vault);
    expect(reg['pkg-a']).toBeUndefined();
    expect(reg['pkg-b']).toBeDefined();
  });

  it('6. quitar un paquete antiguo deja los eventos propios de estudio.ics', async () => {
    const ev = (uid: string) => `BEGIN:VEVENT\nUID:${uid}\nSUMMARY:x\nEND:VEVENT\n`;
    const ics = `BEGIN:VCALENDAR\n${ev('fisiologia-1@x')}${ev('mio-1@x')}END:VCALENDAR\n`;
    const zip = await buildZip([{ path: 'calendar/estudio.ics', data: new TextEncoder().encode(ics) }], '1.0.0');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => zip.buffer }));
    const pkg: NexusPkg = { id: 'old', title: 'O', subject: 'T', summary: 'O', version: '1.0.0', sizeBytes: 1, url: 'https://example.com/o.zip', counts: { notes: 0, cards: 0, questions: 0, events: 2 } };
    await installNexusPkg(vault, pkg);
    await removeNexusPkg(vault, 'old');
    const left = new TextDecoder().decode(await vault.read('calendar/estudio.ics'));
    expect(left).toContain('mio-1@x');
    expect(left).not.toContain('fisiologia-1@x');
  });
});
