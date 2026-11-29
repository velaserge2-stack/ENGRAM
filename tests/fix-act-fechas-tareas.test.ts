import { describe, expect, it } from 'vitest';
import { loadExtra, ATTEMPTS } from '../src/data/extra';
import { dayKey } from '../src/lib/days';
import { parseSessions } from '../src/lib/pomodoro';
import { parseTasks } from '../src/tasks/parse';
import { nextCard } from '../src/srs/queue';
import { MemoryBackend } from '../src/vault/memory';

const T = Date.parse('2026-03-10T10:00:00Z');

describe('ACT-07 · ts no finitos', () => {
  it('parseSessions descarta 1e400 y conserva la válida', () => {
    const s = parseSessions(`{"ts":1e400,"minutes":25}\n{"ts":${T},"minutes":1e400}\n{"ts":${T},"minutes":25}\n`);
    expect(s).toHaveLength(1);
  });
  it('loadExtra descarta finishedAt 1e400', async () => {
    const v = new MemoryBackend();
    await v.write(ATTEMPTS, `{"id":"a","finishedAt":1e400}\n{"id":"b","finishedAt":${T},"elapsedMs":1e400}\n`);
    const { exams } = await loadExtra(v);
    expect(exams).toEqual([{ ts: T, ms: 0 }]);
  });
  it('dayKey no lanza con Infinity ni NaN', () => {
    expect(() => dayKey(Infinity, 'UTC')).not.toThrow();
    expect(() => dayKey(NaN, 'UTC')).not.toThrow();
    expect(dayKey(T, 'UTC')).toBe('2026-03-10');
  });
});

describe('ACT-12 · vallas CommonMark', () => {
  const n = (s: string) => parseTasks(s).length;
  it('``` dentro de una valla de 4 no la cierra', () => {
    expect(n('````\n```\n- [ ] a\n````\n- [ ] b')).toBe(1);
  });
  it('~~~ no cierra una valla ```', () => {
    expect(n('```\n~~~\n- [ ] a\n```\n- [ ] b')).toBe(1);
  });
  it('el cierre no lleva texto y vale más largo', () => {
    expect(n('```\n```js\n- [ ] a\n`````\n- [ ] b')).toBe(1);
  });
  it('sigue ignorando tareas dentro de código', () => {
    expect(n('```\n- [ ] a\n```\n- [ ] b')).toBe(1);
  });
});

describe('ACT-01 · hermanas en aprendizaje', () => {
  it('dos hermanas en aprendizaje vencido se ofrecen seguidas', () => {
    const st = (cid: string) => ({ card: { due: new Date(T - 1000) }, cid }) as never;
    const col = { states: new Map([['n1:a', st('n1:a')], ['n1:b', st('n1:b')]]) } as never;
    const q = { learning: ['n1:a', 'n1:b'], review: [], fresh: [] } as never;
    const seen = new Set(['n1']);
    expect(nextCard(col, q, seen, new Set(), T, 0)).toBe('n1:a');
    expect(nextCard(col, q, seen, new Set(['n1:a']), T, 0)).toBe('n1:b');
  });
});
