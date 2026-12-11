// Auditoría W1: integridad de la bóveda, FSRS y mover/papelera de mazos.
import { describe, expect, it } from 'vitest';
import { loadCollection } from '../src/data/collection';
import { moveCards, moveDeck, removeBlock } from '../src/data/move';
import { setDeckMeta } from '../src/data/ops';
import { trashDecks } from '../src/data/decktrash';
import { noteStore } from '../src/notes/store';
import { dayEnd } from '../src/srs/queue';
import { DEFAULT_PARAMS, parseLog, replay } from '../src/srs/engine';
import { MemoryBackend } from '../src/vault/memory';
import { JOURNAL_PATH, SafeVault } from '../src/vault/safe';
import { checksum, decodeText, readTextOr } from '../src/vault/util';

const NOW = Date.parse('2026-03-10T10:00:00-06:00');
const deck = (name: string, ids: string[], extra = '') => `---\ndeck: ${name}\n${extra}---\n` + ids.map((i) => `Q:: ${i}\nA:: r ^${i}`).join('\n\n') + '\n';

/** Disco que no distingue mayúsculas (como File System Access en macOS/Windows). */
class CI extends MemoryBackend {
  private k = (p: string) => p.toLowerCase();
  override read(p: string) { return super.read(this.k(p)); }
  override write(p: string, d: Uint8Array | string) { return super.write(this.k(p), d); }
  override remove(p: string) { return super.remove(this.k(p)); }
  override move(a: string, b: string) { return super.move(this.k(a), this.k(b)); }
  override exists(p: string) { return super.exists(this.k(p)); }
  override stat(p: string) { return super.stat(this.k(p)); }
}

describe('SafeVault (W1)', () => {
  it('#17 batch: lo leído que otra operación cambió antes de confirmar aborta sin pisarlo', async () => {
    const v = new SafeVault(new MemoryBackend());
    await v.write('decks/d.md', 'viejo');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const p = v.batch(async (tx) => {
      const t = decodeText(await tx.read('decks/d.md'));
      await gate;
      await tx.write('decks/d.md', t + ' +lote');
    });
    await v.write('decks/d.md', 'viejo + otra');
    release();
    await expect(p).rejects.toThrow(/vault\.err_changed/);
    expect(decodeText(await v.read('decks/d.md'))).toBe('viejo + otra');
  });

  it('#17 batch: sin cambios ajenos se confirma', async () => {
    const v = new SafeVault(new MemoryBackend());
    await v.write('a.md', 'a');
    await v.batch(async (tx) => tx.write('a.md', decodeText(await tx.read('a.md')) + 'b'));
    expect(decodeText(await v.read('a.md'))).toBe('ab');
  });

  it('#18 move solo de mayúsculas en un disco sin distinción no borra el contenido', async () => {
    const v = new SafeVault(new CI());
    await v.write('notes/a.md', 'contenido');
    await v.move('notes/a.md', 'notes/A.md');
    expect(decodeText(await v.read('notes/A.md'))).toBe('contenido');
  });

  it('#127 writeStream: si el temporal falta y el destino no tiene lo escrito, falla (no reporta éxito)', async () => {
    const raw = new MemoryBackend();
    const v = new SafeVault(raw);
    let n = 0;
    const move = raw.move.bind(raw);
    raw.move = async (a, b) => { if (a.startsWith('.app/tmp/') && n++ < 2) { await raw.remove(a); throw new Error('E/S'); } return move(a, b); };
    await expect(v.writeStream('media/x.bin', new Blob(['datos']))).rejects.toThrow();
    expect(await raw.exists('media/x.bin')).toBe(false);
    expect(await raw.exists(JOURNAL_PATH)).toBe(true); // el diario no se borra
  });

  it('#128 recuperación a media sesión: se informa por onRecovery', async () => {
    const raw = new MemoryBackend();
    const v = new SafeVault(raw);
    await v.write('a.md', 'a');
    const bytes = new TextEncoder().encode('nuevo');
    await raw.write('.app/tmp/x1', bytes);
    await raw.write(JOURNAL_PATH, JSON.stringify({ v: 1, entries: [{ op: 'write', path: 'a.md', tmp: '.app/tmp/x1', size: bytes.length, hash: checksum(bytes), ts: 1 }] }));
    (v as unknown as { stuck: boolean }).stuck = true;
    let rep: { recovered: string[] } | null = null;
    v.onRecovery = (r) => (rep = r);
    await v.write('b.md', 'b');
    expect(rep!.recovered).toEqual(['a.md']);
    expect(decodeText(await v.read('a.md'))).toBe('nuevo');
  });
});

describe('FSRS (W1)', () => {
  it('#130 dayEnd es el primer instante del día siguiente (al milisegundo)', () => {
    const tz = 'America/Mexico_City';
    const end = dayEnd(NOW + 7 * 60_000 + 13_000, tz, 4); // 10:07:13, no alineado a 15 min
    expect(new Date(end).toISOString()).toBe('2026-03-11T10:00:00.000Z'); // 04:00 local (UTC-6)
  });

  it('#131 parseLog descarta campos informativos no numéricos sin romper el estado', () => {
    const good = JSON.stringify({ id: 'a', ts: NOW, rating: 3, ms: 1500 });
    const bad = JSON.stringify({ id: 'a', ts: NOW + 1000, rating: 3, ms: 'abc', ivl: 'x', due_before: null });
    const { entries, bad: n } = parseLog(`${good}\n${bad}\n`);
    expect(n).toBe(0);
    expect(entries[1]!.ms).toBeUndefined();
    const st = replay(entries, DEFAULT_PARAMS).get('a')!;
    expect(st.history.every((h) => Number.isFinite(h.ms))).toBe(true);
  });
});

describe('mazos (W1)', () => {
  it('#132 removeBlock conserva CRLF y las líneas en blanco del resto', () => {
    const text = '---\ndeck: X\n---\r\nTexto libre\r\n\r\n\r\n\r\nQ:: a\r\nA:: b ^aaaaa\r\n\r\nQ:: c\r\nA:: d ^bbbbb\r\n';
    const out = removeBlock(text, 'aaaaa');
    expect(out).not.toContain('aaaaa');
    expect(out).toContain('Texto libre\r\n\r\n\r\n\r\n');
    expect(out.slice(out.indexOf('Texto'))).not.toMatch(/(^|[^\r])\n/); // ningún LF suelto: sigue todo en CRLF
  });

  it('#19 mover un mazo cuyo `deck:` difiere del archivo lleva sus submazos a la ruta correcta', async () => {
    const v = new SafeVault(new MemoryBackend());
    await v.write('decks/Cardio.md', deck('Cardiología', ['c1']));
    await v.write('decks/Cardio/x.md', deck('X', ['x1']));
    await v.write('decks/Urg.md', deck('Urg', ['u1']));
    const col = await loadCollection(v, DEFAULT_PARAMS, NOW);
    await moveDeck(v, col, col.decks.find((d) => d.path === 'decks/Cardio.md')!, 'Urg');
    expect(await v.exists('decks/Urg/Cardio/x.md')).toBe(true);
    expect(await v.exists('decks/Cardio/x.md')).toBe(false);
    expect(await v.exists('decks/Urg/Cardio.md')).toBe(true);
  });

  it('#84 moveCards y setDeckMeta respetan el documento abierto en el editor', async () => {
    const v = new SafeVault(new MemoryBackend());
    await v.write('decks/A.md', deck('A', ['a1', 'a2']));
    await v.write('decks/B.md', deck('B', ['b1']));
    const col = await loadCollection(v, DEFAULT_PARAMS, NOW);
    const [A, B] = [col.decks.find((d) => d.name === 'A')!, col.decks.find((d) => d.name === 'B')!];
    await noteStore.load(v, 'decks/B.md');
    noteStore.set(v, 'decks/B.md', (noteStore.peek('decks/B.md') ?? '') + '\nnota sin guardar\n'); // cambio pendiente
    const r = await moveCards(v, col, ['a1'], B);
    expect(r.moved).toBe(1);
    const open = noteStore.peek('decks/B.md')!;
    expect(open).toContain('nota sin guardar');
    expect(open).toContain('^a1');
    await noteStore.flush('decks/B.md');
    const disk = await readTextOr(v, 'decks/B.md', '');
    expect(disk).toContain('nota sin guardar');
    expect(disk).toContain('^a1');
    expect(await readTextOr(v, A.path, '')).not.toContain('^a1');
    await setDeckMeta(v, 'decks/B.md', { new_per_day: 5 });
    expect(noteStore.peek('decks/B.md')).toContain('new_per_day: 5');
    await noteStore.flush('decks/B.md');
    expect(await readTextOr(v, 'decks/B.md', '')).toContain('^a1');
    await noteStore.forget('decks/B.md');
  });

  it('#133 duplicar tarjetas no reutiliza un ID del historial', async () => {
    const v = new SafeVault(new MemoryBackend());
    await v.write('decks/A.md', deck('A', ['a1']));
    await v.write('decks/B.md', deck('B', ['a1x']));
    const col = await loadCollection(v, DEFAULT_PARAMS, NOW);
    // el primer ID que saldría está ocupado solo en el historial (tarjeta archivada)
    const busy = Math.floor(0.5 * 36 ** 5).toString(36);
    col.log.push({ id: busy, ts: NOW, rating: 3 });
    const rnd = Math.random;
    const seq = [0.5, 0.25];
    Math.random = () => seq.shift() ?? 0.75;
    try {
      const B = col.decks.find((d) => d.name === 'B')!;
      await moveCards(v, col, ['a1'], B, 'duplicate');
    } finally { Math.random = rnd; }
    expect(await readTextOr(v, 'decks/B.md', '')).not.toContain(`^${busy}`);
  });

  it('#134 trashDecks es todo o nada', async () => {
    const raw = new MemoryBackend();
    const v = new SafeVault(raw);
    await v.write('decks/A.md', deck('A', ['a1']));
    await v.write('decks/B.md', deck('B', ['b1']));
    const col = await loadCollection(v, DEFAULT_PARAMS, NOW);
    const [A, B] = [col.decks[0]!, col.decks[1]!];
    // B ya no existe cuando se va a mover: el lote falla y A debe quedarse donde estaba
    await v.remove('decks/B.md');
    await expect(trashDecks(v, col, [A, B], NOW)).rejects.toThrow();
    expect(await v.exists('decks/A.md')).toBe(true);
    expect(await v.exists('.app/papelera-mazos')).toBe(false);
  });

  it('#135 loadCollection no pisa un guardado ocurrido entre la lectura y la escritura de IDs', async () => {
    const raw = new MemoryBackend();
    const v = new SafeVault(raw);
    await v.write('decks/A.md', '---\ndeck: A\n---\nQ:: sin id\nA:: r\n');
    await v.write('decks/B.md', '---\ndeck: B\n---\nQ:: otra\nA:: r\n');
    let once = true;
    const read = raw.read.bind(raw);
    // justo tras leer A por primera vez, «el editor» guarda texto nuevo en A
    raw.read = async (p) => {
      const r = await read(p);
      if (p === 'decks/B.md' && once) { once = false; await raw.write('decks/A.md', '---\ndeck: A\n---\nQ:: sin id\nA:: r\n\nTexto del editor\n'); }
      return r;
    };
    await loadCollection(v, DEFAULT_PARAMS, NOW);
    expect(decodeText(await read('decks/A.md'))).toContain('Texto del editor');
  });
});
