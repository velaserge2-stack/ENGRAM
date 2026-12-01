import { describe, expect, it } from 'vitest';
import { noteStore } from '../src/notes/store';
import { MemoryBackend } from '../src/vault/memory';
import { SafeVault } from '../src/vault/safe';
import { readText } from '../src/vault/util';

describe('NoteStore: una sola fuente para la pestaña Notas y los paneles', () => {
  it('dos vistas de la misma nota ven lo mismo al instante y se guarda una vez', async () => {
    const v = new SafeVault(new MemoryBackend());
    await v.write('notes/A/B/n.md', 'hola');
    const seenA: string[] = [], seenB: string[] = [];
    const ua = noteStore.subscribe(v, 'notes/A/B/n.md', (t) => seenA.push(t));
    const ub = noteStore.subscribe(v, 'notes/A/B/n.md', (t) => seenB.push(t));
    expect(await noteStore.load(v, 'notes/A/B/n.md')).toBe('hola');
    noteStore.set(v, 'notes/A/B/n.md', 'hola mundo'); // escribe el panel…
    expect(seenA).toEqual(['hola mundo']); // …y la pestaña lo ve sin recargar
    expect(seenB).toEqual(['hola mundo']);
    await noteStore.flush('notes/A/B/n.md');
    expect(await readText(v, 'notes/A/B/n.md')).toBe('hola mundo');
    // un cambio externo (importar, restaurar) se recarga si no hay nada pendiente
    await v.write('notes/A/B/n.md', 'desde fuera');
    await noteStore.refresh(v, 'notes/A/B/n.md');
    expect(seenA.at(-1)).toBe('desde fuera');
    ua(); ub();
    await noteStore.forget('notes/A/B/n.md');
  });
  it('no pisa lo escrito: un cambio pendiente gana a una recarga', async () => {
    const v = new SafeVault(new MemoryBackend());
    await v.write('notes/x.md', 'a');
    await noteStore.load(v, 'notes/x.md');
    noteStore.set(v, 'notes/x.md', 'b');
    await noteStore.refresh(v, 'notes/x.md'); // hay un guardado pendiente: no se recarga
    expect(noteStore.peek('notes/x.md')).toBe('b');
    await noteStore.forget('notes/x.md');
    expect(await readText(v, 'notes/x.md')).toBe('b');
  });
});

describe('NoteStore: renombrar con el editor aún abierto', () => {
  it('lo tecleado durante la espera no se guarda en la ruta vieja', async () => {
    const v = new SafeVault(new MemoryBackend());
    await v.write('notes/Carrera.md', 'a');
    await noteStore.load(v, 'notes/Carrera.md');
    noteStore.hold('notes/Carrera.md');
    noteStore.set(v, 'notes/Carrera.md', 'ab');
    expect(noteStore.pending('notes/Carrera.md')).toBe(false);
    expect(noteStore.release('notes/Carrera.md', false)).toBe('ab');
    await noteStore.forget('notes/Carrera.md');
    expect(await readText(v, 'notes/Carrera.md')).toBe('a');
  });
  it('si el renombrado falla, se guarda donde estaba', async () => {
    const v = new SafeVault(new MemoryBackend());
    await v.write('notes/F.md', 'a');
    await noteStore.load(v, 'notes/F.md');
    noteStore.hold('notes/F.md');
    noteStore.set(v, 'notes/F.md', 'ab');
    expect(noteStore.release('notes/F.md', true)).toBeNull();
    await noteStore.forget('notes/F.md');
    expect(await readText(v, 'notes/F.md')).toBe('ab');
  });
});

describe('autoguardado fallido: aviso visible sin repetir', () => {
  it('avisa una vez por nota hasta que vuelva a guardar bien', async () => {
    const { onNoteSaveFailed } = await import('../src/notes/store');
    const v = new SafeVault(new MemoryBackend());
    await v.write('notes/f.md', 'a');
    await noteStore.load(v, 'notes/f.md');
    const avisos: string[] = [];
    onNoteSaveFailed((p) => avisos.push(p));
    const write = v.write.bind(v);
    let fail = true;
    v.write = (async (p: string, d: string) => { if (fail) throw new Error('disco'); return write(p, d); }) as typeof v.write;
    noteStore.set(v, 'notes/f.md', 'b');
    await noteStore.flush('notes/f.md').catch(() => undefined);
    noteStore.set(v, 'notes/f.md', 'c');
    await noteStore.flush('notes/f.md').catch(() => undefined);
    expect(avisos).toEqual(['notes/f.md']); // sin spam
    fail = false;
    noteStore.set(v, 'notes/f.md', 'd');
    await noteStore.flush('notes/f.md');
    fail = true;
    noteStore.set(v, 'notes/f.md', 'e');
    await noteStore.flush('notes/f.md').catch(() => undefined);
    expect(avisos).toEqual(['notes/f.md', 'notes/f.md']); // volvió a guardar bien: el siguiente fallo avisa
    onNoteSaveFailed(() => {});
    await noteStore.forget('notes/f.md').catch(() => undefined); // devuelve el último guardado (fallido)
  });
});

describe('NoteStore: limpieza al desuscribir y forget con escritura en vuelo', () => {
  it('subscribe+load+set+unsubscribe del único listener guarda y limpia docs (peek===null)', async () => {
    const v = new SafeVault(new MemoryBackend());
    const p = 'notes/unsub.md';
    await v.write(p, 'inicial');
    const un = noteStore.subscribe(v, p, () => {});
    await noteStore.load(v, p);
    noteStore.set(v, p, 'editado');
    un();
    await noteStore.flush(p);
    expect(await readText(v, p)).toBe('editado');
    expect(noteStore.peek(p)).toBeNull();
  });

  it('forget: un set llegado durante el flush en vuelo también se escribe antes de terminar', async () => {
    const v = new SafeVault(new MemoryBackend());
    const p = 'notes/forget-race.md';
    await v.write(p, 'v0');
    await noteStore.load(v, p);
    const write = v.write.bind(v);
    let release!: () => void;
    let reached!: () => void;
    const atWrite = new Promise<void>((r) => (reached = r));
    let gate: Promise<void> | null = new Promise<void>((r) => (release = r));
    v.write = (async (path: string, data: string | Uint8Array) => {
      if (path === p && gate) { const g = gate; gate = null; reached(); await g; }
      return write(path, data);
    }) as typeof v.write;

    noteStore.set(v, p, 'v1');
    const f = noteStore.forget(p);
    await atWrite;
    noteStore.set(v, p, 'v2');
    release();
    await f;
    expect(await readText(v, p)).toBe('v2');
    expect(noteStore.peek(p)).toBeNull();
  });
});
