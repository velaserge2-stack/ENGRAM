import { describe, expect, it, vi } from 'vitest';
import { moveNotes } from '../src/notes/move';
import { noteStore } from '../src/notes/store';
import { noteTexts } from '../src/notes/textcache';
import { MemoryBackend } from '../src/vault/memory';
import { SafeVault } from '../src/vault/safe';
import { readTextOr, walk } from '../src/vault/util';

/** IndexedDB mínima en memoria (solo lo que usa textcache). */
function fakeIDB() {
  const rows = new Map<string, { k: string }>();
  const ok = (fn: () => void) => queueMicrotask(fn);
  const store = {
    getAll: () => { const q: { onsuccess?: () => void; result?: unknown } = {}; ok(() => { q.result = [...rows.values()]; q.onsuccess?.(); }); return q; },
    put: (r: { k: string }) => void rows.set(r.k, r),
    delete: (k: string) => void rows.delete(k),
  };
  const db = { objectStoreNames: { contains: () => false }, createObjectStore: () => {}, transaction: () => { const t: { oncomplete?: () => void; objectStore: () => typeof store } = { objectStore: () => store }; setTimeout(() => t.oncomplete?.(), 0); return t; } };
  vi.stubGlobal('IDBKeyRange', { bound: () => null });
  vi.stubGlobal('indexedDB', { open: () => { const r: { result: unknown; onupgradeneeded?: () => void; onsuccess?: () => void } = { result: db }; ok(() => { r.onupgradeneeded?.(); r.onsuccess?.(); }); return r; } });
}

describe('B-notes-5: lectura fallida no se guarda en la caché', () => {
  it('la nota que falló una vez se relee la siguiente', async () => {
    fakeIDB();
    const v = new SafeVault(new MemoryBackend());
    await v.write('notes/A.md', 'hola');
    const files = (await walk(v, 'notes')).filter((f) => f.path.endsWith('.md'));
    const read = v.read.bind(v);
    let fail = true;
    v.read = ((p: string) => (fail ? Promise.reject(new Error('EIO')) : read(p))) as typeof v.read;
    expect((await noteTexts(v, files)).get('notes/A.md')).toBe('');
    fail = false;
    expect((await noteTexts(v, files)).get('notes/A.md')).toBe('hola');
    vi.unstubAllGlobals();
  });
});

describe('B-notes-6: mover con una nota abierta con guardado pendiente', () => {
  it('los enlaces reescritos y lo tecleado sobreviven', async () => {
    const v = new SafeVault(new MemoryBackend());
    await v.write('notes/Cardio/Bloqueos.md', '# B');
    await v.write('notes/Cardio/Ondas.md', 'Ver [[Cardio/Bloqueos]]');
    await noteStore.load(v, 'notes/Cardio/Ondas.md');
    noteStore.set(v, 'notes/Cardio/Ondas.md', 'Ver [[Cardio/Bloqueos]] tecleado');
    expect(noteStore.pending('notes/Cardio/Ondas.md')).toBe(true);
    await moveNotes(v, ['notes/Cardio/Bloqueos.md'], 'Urgencias');
    expect(noteStore.peek('notes/Cardio/Ondas.md')).toBe('Ver [[Urgencias/Bloqueos]] tecleado');
    await noteStore.flush('notes/Cardio/Ondas.md');
    expect(await readTextOr(v, 'notes/Cardio/Ondas.md', '')).toBe('Ver [[Urgencias/Bloqueos]] tecleado');
    await noteStore.forget('notes/Cardio/Ondas.md');
  });

  it('lo tecleado mientras corre el lote se conserva', async () => {
    const mem = new MemoryBackend();
    const mv = mem.move.bind(mem);
    let typed = false;
    mem.move = (async (from: string, to: string) => {
      await mv(from, to);
      // el lote ya dejó la nota reescrita en su sitio: el usuario teclea justo ahora
      if (!typed && to === 'notes/Cardio/Ondas.md') { typed = true; noteStore.set(v, to, 'Ver [[Cardio/Bloqueos]] tecleado ahora'); }
    }) as typeof mem.move;
    const v = new SafeVault(mem);
    await v.write('notes/Cardio/Bloqueos.md', '# B');
    await v.write('notes/Cardio/Ondas.md', 'Ver [[Cardio/Bloqueos]]');
    await noteStore.load(v, 'notes/Cardio/Ondas.md');
    await moveNotes(v, ['notes/Cardio/Bloqueos.md'], 'Urgencias');
    expect(typed).toBe(true);
    expect(noteStore.peek('notes/Cardio/Ondas.md')).toBe('Ver [[Urgencias/Bloqueos]] tecleado ahora');
    await noteStore.flush('notes/Cardio/Ondas.md');
    expect(await readTextOr(v, 'notes/Cardio/Ondas.md', '')).toBe('Ver [[Urgencias/Bloqueos]] tecleado ahora');
    await noteStore.forget('notes/Cardio/Ondas.md');
  });

  it('lote revertido: el editor no recibe los enlaces reescritos', async () => {
    const mem = new MemoryBackend();
    const v = new SafeVault(mem);
    await v.write('notes/Cardio/Bloqueos.md', '# B');
    await v.write('notes/Cardio/Ondas.md', 'Ver [[Cardio/Bloqueos]]');
    await noteStore.load(v, 'notes/Cardio/Ondas.md');
    const rd = mem.read.bind(mem);
    // el lote falla al leer el calendario/marcadores tras reescribir las notas
    mem.read = ((p: string) => (p === 'calendar/estudio.ics' ? Promise.reject(new Error('EIO')) : rd(p))) as typeof mem.read;
    await expect(moveNotes(v, ['notes/Cardio/Bloqueos.md'], 'Urgencias')).rejects.toThrow();
    expect(noteStore.peek('notes/Cardio/Ondas.md')).toBe('Ver [[Cardio/Bloqueos]]');
    await noteStore.forget('notes/Cardio/Ondas.md');
  });
});
