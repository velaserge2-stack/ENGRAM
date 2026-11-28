import { describe, expect, it } from 'vitest';
import { accuracy, trueRetention, activity, doneToday, todayProgress } from '../src/lib/stats';
import { compile, type Row } from '../src/lib/query';
import { fromICS, toICS } from '../src/lib/ics';
import { parseFrontmatter, stringifyFrontmatter } from '../src/lib/frontmatter';
import { awakePanels } from '../src/lib/canvaszoom';
import { resolveColor } from '../src/lib/palette';
import { mix } from '../src/lib/noise';
import { parseNovedades } from '../src/lib/novedades';
import { parseText } from '../src/sim/parse';
import { draftToBank } from '../src/sim/draft';
import { State } from '../src/srs/engine';

const D = 86_400_000;
describe('w2 lib', () => {
  it('#25 los repasos deshechos no cuentan', () => {
    const t0 = Date.UTC(2026, 0, 5, 15);
    const log = [] as never[] as import('../src/srs/engine').LogEntry[];
    for (let i = 0; i < 10; i++) log.push({ id: 'c' + i, ts: t0 + i * 1000, rating: 1, ms: 1000, state: State.Review });
    for (let i = 0; i < 5; i++) log.push({ id: 'c' + i, ts: t0 + 20_000 + i, op: 'undo', ref: t0 + i * 1000 });
    expect(todayProgress(log, '2026-01-05', 'UTC', 4).studied).toBe(5);
    expect(activity(log, { pomodoro: [], exams: [] }, 'UTC', 4).get('2026-01-05')!.cards).toBe(5);
    expect(doneToday({ log, states: new Map() } as never, '2026-01-05', 'UTC', 4).again).toBe(5);
  });
  it('#26/#137 consultas', () => {
    const now = 1e12;
    const r = (o: Partial<Row>): Row => ({ cid: 'a', front: 'x', deck: 'd', type: 'basic', state: State.Review, due: now + 2.5 * D, lapses: 0, reps: 1, stability: 1, difficulty: 1, suspended: false, tags: ['cardio/ecg'], ...o });
    expect(compile('due:2')(r({}), now)).toBe(true);
    expect(compile('due:3')(r({}), now)).toBe(false);
    expect(compile('tag:cardio')(r({}), now)).toBe(true);
    expect(compile('is:constructor')(r({}), now)).toBe(false);
    expect(compile('is:due')(r({ due: now - 1, suspended: true }), now)).toBe(false);
    expect(compile('is:buried')(r({ buried: '2999-01-01' }), now)).toBe(true);
  });
  it('is:buried usa dayStartHour y el now del predicado', () => {
    const tz = 'America/Mexico_City';
    const at = Date.parse('2026-03-10T05:00:00-06:00'); // antes del corte de las 6: sigue siendo el día 9
    const row = { cid: 'a', front: 'x', deck: 'd', type: 'basic', state: State.Review, due: at, lapses: 0, reps: 1, stability: 1, difficulty: 1, suspended: false, tags: [], buried: '2026-03-09' } as Row;
    expect(compile('is:buried', 8, tz, 6)(row, at)).toBe(true);
    expect(compile('is:buried', 8, tz, 4)(row, at)).toBe(false);
  });
  it('#27 fold por octetos sin partir caracteres', () => {
    const b = { uid: 'u', title: 't', start: Date.UTC(2026, 0, 5, 10), end: Date.UTC(2026, 0, 5, 11), note: 'ñ'.repeat(80) + '😀'.repeat(30), rrule: '', until: '', links: [], done: [] } as never;
    const t = toICS([b]);
    for (const l of t.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(fromICS(t)[0]!.note).toBe('ñ'.repeat(80) + '😀'.repeat(30));
  });
  it('#83 frontmatter', () => {
    const d = { a: 'a\rb\u0001c', b: 'Parcial #2' };
    const s = stringifyFrontmatter(d, '');
    expect(s).toContain('"Parcial #2"');
    expect(parseFrontmatter(s).data).toEqual(d);
    expect(parseFrontmatter('---\nb: Parcial #2\n---\n').data.b).toBe('Parcial #2');
  });
  it('#138/#139/#140/#144', () => {
    const p = [{ id: 'a', x: 0, y: 0, w: 10, h: 10 }];
    expect([...awakePanels(p, { x: 0, y: 0, k: 1 }, 100, 100, null, 0)]).toEqual([]);
    expect(resolveColor('constructor', false)).toMatch(/^#/);
    const m = mix({ rain: 1, wind: 1, fan: 1 }, 0.1, 8000);
    expect(Math.max(...m.map(Math.abs))).toBeLessThan(1);
    expect(parseNovedades({ id: 'x', en: { mejoro: [], nuevo: [] }, es: { mejoro: ['a'], nuevo: [] } }, 'en')?.mejoro).toEqual(['a']);
  });
  it('#82 respuesta con paréntesis', () => {
    const q = parseText('1. Pregunta\nA. uno\nB. dos\nC. tres\nRespuesta: C (la que menciona a los pacientes)\n')[0]!;
    expect(q.answer).toEqual(['C']);
    const ans = (r: string) => parseText(`1. P\nA. a\nB. b\nC. c\nD. d\nRespuesta: ${r}\n`)[0]!.answer;
    expect(ans('b) A nivel renal')).toEqual(['B']);
    expect(ans('b) Hígado')).toEqual(['B']);
    expect(ans('c. Estómago')).toEqual(['C']);
    expect(ans('la b')).toEqual(['B']);
    expect(ans('a, c')).toEqual(['A', 'C']);
    expect(ans('a - c')).toEqual(['A', 'C']);
    expect(ans('A-C')).toEqual(['A', 'C']);
    expect(ans('b-d')).toEqual(['B', 'D']);
    expect(ans('A. y C.')).toEqual(['A', 'C']);
    expect(draftToBank({ name: 'x', minutes: 5000, shuffle: false, qs: [] } as never).minutes).toBe(720);
  });
});
import { occurrences } from '../src/lib/ics';
describe('w2 ics until', () => {
  it('#28 UNTIL coincide con el día local', () => {
    const start = new Date(2026, 11, 29, 19, 0).getTime();
    const b = { uid: 'u', title: 't', start, end: start + 3600e3, note: '', rrule: 'DAILY', until: '2026-12-31', links: [], done: [] } as never;
    const back = fromICS(toICS([b]))[0]!;
    expect(back.until).toBe('2026-12-31');
    const day = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    expect(occurrences(back, '2026-12-01', '2027-01-31', day).length).toBe(3);
  });
  it('#28 UNTIL en México y París (literales, sin repetición extra)', () => {
    const old = process.env.TZ;
    try {
      for (const [tz, lit] of [['America/Mexico_City', '20270101T055959Z'], ['Europe/Paris', '20261231T225959Z']] as const) {
        process.env.TZ = tz;
        const start = new Date(2026, 11, 29, 19, 0).getTime();
        const b = { uid: 'u', title: 't', start, end: start + 3600e3, note: '', rrule: 'DAILY', until: '2026-12-31', links: [], done: [] } as never;
        const t = toICS([b]);
        expect(t).toContain(`UNTIL=${lit}`);
        const back = fromICS(t)[0]!;
        expect(back.until).toBe('2026-12-31');
        const day = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
        expect(occurrences(back, '2026-12-01', '2027-01-31', day).length).toBe(3);
        // formato heredado (UTC fin de día): no se corre un día en París
        expect(fromICS(t.replace(/UNTIL=\w+/, 'UNTIL=20261231T235959Z'))[0]!.until).toBe('2026-12-31');
      }
    } finally { if (old === undefined) delete process.env.TZ; else process.env.TZ = old; }
  });
});

describe('w2 deshechos y letras', () => {
  it('retención y precisión ignoran repasos deshechos', () => {
    const now = 100 * 864e5;
    const log = [] as import('../src/srs/engine').LogEntry[];
    for (let i = 0; i < 5; i++) {
      log.push({ id: 'a', ts: now - 1000 - i, rating: 1, state: State.Review, ivl: 30 });
      log.push({ id: 'a', ts: now - 500 - i, op: 'undo', ref: now - 1000 - i });
    }
    log.push({ id: 'b', ts: now - 100, rating: 3, state: State.Review, ivl: 30 });
    expect(trueRetention(log, now)).toEqual({ value: 1, n: 1 });
    expect(accuracy(log, now)).toEqual({ value: 1, n: 1 });
  });
  it('Respuesta con letra y texto', () => {
    const one = (a: string) => parseText(`1. P\nA. uno\nB. dos\nC. tres\nRespuesta: ${a}\n`)[0]!.answer;
    expect(one('b) Hígado')).toEqual(['B']);
    expect(one('c. Estómago')).toEqual(['C']);
    expect(one('la b')).toEqual(['B']);
    expect(one('C (la que menciona a los pacientes)')).toEqual(['C']);
  });
});
