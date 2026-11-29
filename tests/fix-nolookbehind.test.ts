// ACT-18: sin lookbehind en src (Safari < 16.4) y equivalencia con las regex antiguas. ACT-13: fences ~~~ en outline.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { named } from '../src/chat/delete';
import { showKey } from '../src/lib/keys';
import { compatibleMarkdown } from '../src/notes/io';
import { activeMarks, clearFormat, tableAt } from '../src/notes/format';
import { fenceStep } from '../src/notes/fence';
import { outline, plaudGroupKey, replaceAll, wikilinks } from '../src/notes/model';
import { plainText } from '../src/md/render';
import { parseText } from '../src/sim/parse';
import { stickyTitle } from '../src/stickies/model';

const R = (src: string, flags = '') => new RegExp(src, flags); // las regex antiguas, construidas en tiempo de ejecución

function* files(dir: string): Generator<string> {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(ts|tsx|js|mjs)$/.test(n)) yield p;
  }
}

describe('sin lookbehind en src', () => {
  it('ninguna regex usa (?<= ni (?<!', () => {
    const bad: string[] = [];
    for (const f of files('src')) {
      readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
        if (!/\(\?<[=!]/.test(l)) return;
        if (/^\s*(\/\/|\*|\/\*)/.test(l)) return; // comentarios
        bad.push(`${f}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });
});

let seed = 12345;
const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
const gen = (alpha: string[], max = 14) => Array.from({ length: 1 + rnd(max) }, () => alpha[rnd(alpha.length)]!).join('');
const fuzz = (alpha: string[], n: number, f: (s: string) => void, max?: number) => { for (let i = 0; i < n; i++) f(gen(alpha, max)); };

describe('equivalencia con las regex antiguas', () => {
  it('compatibleMarkdown: [[x]] vs ![[x]], ++u++ con vecinos', () => {
    const oldLinks = (s: string) => s.replace(R('(?<!!)\\[\\[([^\\]|#]+)(?:#([^\\]|]+))?(?:\\|([^\\]]+))?\\]\\]', 'g'), (_, t: string, h?: string, a?: string) => `[${a ?? (h ? `${t}#${h}` : t)}](${encodeURI(t.trim())}.md${h ? `#${encodeURI(h.trim())}` : ''})`).replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, (_, f: string) => `![](${encodeURI(f.trim())})`);
    const oldU = (s: string, to: string) => s.replace(R('(?<![\\p{L}\\p{N}_+])\\+\\+(\\S[^+\\n]*?)\\+\\+', 'gu'), to);
    for (const s of ['[[a]] ![[b]] [[c#h|x]]', '![[[a]]', '[[a]][[b]]![[c]][[d]]', '++a++ ++b++', 'x++a++ ++a++y ++a++++b++ é++a++', '+++a++ ++a+++', '++a++b++c++'])
      for (const colors of ['keep', 'html', 'plain'] as const) {
        let want = s;
        want = oldLinks(want);
        if (colors === 'html') want = oldU(want, '<u>$1</u>');
        if (colors === 'plain') want = oldU(want, '$1');
        expect(compatibleMarkdown(s, { links: true, colors })).toBe(want);
      }
    fuzz(['[', ']', '!', 'a', '|', '#', '+', ' ', 'é', '_', '\n'], 600, (s) => {
      expect(compatibleMarkdown(s, { links: true, colors: 'html' })).toBe(oldU(oldLinks(s), '<u>$1</u>'));
      expect(compatibleMarkdown(s, { links: false, colors: 'plain' })).toBe(oldU(s, '$1'));
    });
  });

  it('wikilinks: [[a]] vs ![[a]]', () => {
    const old = (t: string) => [...t.matchAll(R('(?<!!)\\[\\[([^\\]|#]+)(?:#[^\\]|]*)?(?:\\|[^\\]]*)?\\]\\]', 'g'))].map((m) => m[1]!.trim());
    for (const s of ['![[a]] [[b]]', '![[[a]]', '[[a]][[b]]', '!![[x]]']) expect(wikilinks(s)).toEqual(old(s));
    fuzz(['[', ']', '!', 'a', '|', '#', ' '], 800, (s) => expect(wikilinks(s)).toEqual(old(s)));
  });

  it('plainText y stickyTitle: _x_ con letras alrededor, ++u++', () => {
    const oldU = R('(?<![\\p{L}\\p{N}_])_+(\\S[^_\\n]*?)_+(?![\\p{L}\\p{N}_])', 'gu');
    const oldPlain = (s: string) => s.replace(/\+\+(\S[^+\n]*?)\+\+/g, '$1').replace(/(\*{1,3})(\S(?:[^*\n]*\S)?)\1/g, '$2').replace(oldU, '$1').replace(/`/g, '').replace(/\s+/g, ' ').trim();
    for (const s of ['_x_', 'a_x_', '_x_a', 'é_x_', '__x__ __y__', '_a__b_', 'snake_case_name _ok_']) expect(plainText(s)).toBe(oldPlain(s));
    fuzz(['_', 'a', 'é', ' ', '1', '*', '+', '`'], 800, (s) => expect(plainText(s)).toBe(oldPlain(s)));
    const oldSticky = (b: string, fb: string) => {
      const line = b.split('\n').map((l) => l.replace(/^\s*(#{1,6}|[-*+]( \[[ xX]\])?|\d+\.|>)\s*/, '').replace(/[*~`=[\]]/g, '').replace(R('(?<![\\p{L}\\p{N}+])\\+\\+(\\S[^+]*?)\\+\\+', 'gu'), '$1').replace(R('(?<![\\p{L}\\p{N}])_+(\\S[^_]*?)_+(?![\\p{L}\\p{N}])', 'gu'), '$1').trim()).find(Boolean);
      return [...(line ?? fb)].slice(0, 60).join('').trim() || fb;
    };
    fuzz(['_', 'a', 'é', ' ', '+', '#', '\n', '*', '-'], 800, (s) => expect(stickyTitle(s, 'fb')).toBe(oldSticky(s, 'fb')));
  });

  it('activeMarks (*cursiva* vs **negrita**) y tablas con \\|', () => {
    const oldStar = R('(?<!\\*)\\*(?!\\*)(?=\\S)(.+?)(?<!\\*)\\*(?!\\*)', 'g');
    const oldActive = (line: string, p: number) => [...line.matchAll(oldStar)].some((x) => p > x.index! && p < x.index! + x[0].length);
    fuzz(['*', 'a', ' ', 'b'], 1500, (s) => {
      for (let p = 0; p <= s.length; p++) expect(activeMarks(s, p).has('*')).toBe(oldActive(s, p));
    }, 12);
    expect(activeMarks('a *b* c', 4).has('*')).toBe(true);
    expect(activeMarks('a **b** c', 5).has('*')).toBe(false);
    const oldCells = (l: string) => l.trim().replace(/^\|/, '').replace(R('(?<!\\\\)\\|$'), '').split(R('(?<!\\\\)\\|')).map((c) => c.trim());
    const tbl = (row: string) => `| h | i |\n|---|---|\n${row}`;
    fuzz(['|', '\\', 'a', ' ', 'b'], 600, (s) => {
      const t = tbl('|' + s);
      const r = tableAt(t, t.length)!;
      const want = oldCells('|' + s);
      const w = Math.max(2, want.length);
      expect(r.rows[1]).toEqual([...want, ...Array(w - want.length).fill('')]);
    });
    const t = tbl('| a\\|b | c |');
    expect(tableAt(t, t.length)!.rows[1]).toEqual(['a\\|b', 'c']);
  });

  it('clearFormat: negrita/tachado/cursiva sueltos', () => {
    const old = (seg: string) => {
      const keep: string[] = [];
      const masked = seg.replace(/!?\[\[[^\]\n]*\]\]|`[^`\n]*`/g, (x) => `\u0000${keep.push(x) - 1}\u0000`);
      return masked.replace(/\[([^\]\n]+)\]\{(?:\.[a-z]+\s*)+\}/g, '$1').replace(/(\+\+|==)(\S[^\n]*?)\1/g, '$2').replace(R('(?<![\\w*])(\\*\\*|~~)(?=\\S)([^\\n]*?)(?<=\\S)\\1', 'g'), '$2').replace(R('(?<!\\d)(?:\\*\\*|~~)|(?:\\*\\*|~~)(?!\\d)', 'g'), '').replace(R('(?<![\\w*])\\*(?!\\s)|(?<=\\S)\\*(?![\\w*])', 'g'), '').replace(/\u0000(\d+)\u0000/g, (_m, i: string) => keep[Number(i)]!);
    };
    for (const s of ['2**3 y **x**', 'palabra**negrita**', 'foo**', 'a~~b~~', '*a* **b** ***c***', '1**2 3~~4', 'x * y', '**a **b** c**', '****', '** a**'])
      expect(clearFormat({ text: s, s: 0, e: s.length }).text).toBe(old(s));
    fuzz(['*', '~', 'a', ' ', '1', '_', '+', '=', '\n', '`', '[', ']'], 3000, (s) => {
      // las expansiones previas (marcas que rodean la selección) no aplican con s=0, e=len
      expect(clearFormat({ text: s, s: 0, e: s.length }).text).toBe(old(s));
    }, 16);
  });

  it('plaudGroupKey y replaceAll (palabra completa)', () => {
    const oldKey = (name: string) => name.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(R('[\\s_-]*[([]?(?<![\\p{L}\\p{N}])(summary|resumen|transcript(ion)?|transcripci[oó]n|mind ?map|mapa ?mental|notes?|audio)(?![\\p{L}\\p{N}])[)\\]]?[\\s_-]*', 'gu'), ' ').replace(/[\s_-]+/g, ' ').trim();
    for (const s of ['Clase 1 - Summary.md', 'clase_audio.mp3', 'xaudio audio_', 'Resumen (Notes)', 'mapa mental-notes', 'notesx notes', 'é audio', 'a-audio', '[audio]'])
      expect(plaudGroupKey(s)).toBe(oldKey(s));
    fuzz(['audio', 'notes', 'a', ' ', '_', '-', '(', ')', '[', ']', 'é', '1', 'resumen'], 1500, (s) => expect(plaudGroupKey(s)).toBe(oldKey(s)), 8);
    const oldRep = (text: string, from: string, to: string) => text.replace(R(`(?<![\\p{L}\\p{N}])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu'), to);
    for (const [t, f] of [['bio biología abio bio.', 'bio'], ['aa a aaa a', 'a'], ['1a a1 a', 'a'], ['😀a a😀', 'a']] as const) expect(replaceAll(t, f, 'X').text).toBe(oldRep(t, f, 'X'));
    fuzz(['a', 'b', ' ', 'é', '1', '.'], 800, (s) => expect(replaceAll(s, 'a', 'X').text).toBe(oldRep(s, 'a', 'X')));
  });

  it('opción de test con * final (sim/parse) y showKey', () => {
    const old = (t: string) => (R('(?<!\\*)\\s*\\*$').test(t) ? [t.replace(R('(?<!\\*)\\s*\\*$'), ''), true] : [t, false]);
    const mine = (t: string) => parseText(`1. Pregunta\nA) ${t}\nB) otra`)[0];
    for (const t of ['x *', 'x*', 'x **', 'x * *', 'x* *', '*', '**', 'x', 'x \t*']) {
      const [txt, star] = old(t.trim()) as [string, boolean];
      const q = mine(t);
      expect(q?.options[0]?.text).toBe(txt);
      expect(q?.answer.includes('A')).toBe(star);
    }
    expect(showKey('Space')).toBe('␣');
    expect(showKey('mod+Space')).toBe('⌘␣');
    expect(showKey('shift+Space', false)).toBe('Shift+␣');
    expect(showKey('SpaceX')).toBe('SpaceX');
    expect(showKey('mod+k')).toBe('⌘K');
  });

  it('named(): nombre como palabra completa', () => {
    const p = { resumen: 'Bio', destino: 'notes/Bio.md', op: undefined } as never;
    expect(named('borra bio ya', p)).toBe(true);
    expect(named('borra biología', p)).toBe(false);
    expect(named('abio bio', p)).toBe(true);
    expect(named('abio', p)).toBe(false);
  });
});

describe('ACT-13: fences en outline', () => {
  it('~~~, ``` y fences de 4 backticks', () => {
    const o = (s: string) => outline(s).map((h) => h.text);
    expect(o('# A\n~~~md\n## no\n~~~\n## B')).toEqual(['A', 'B']);
    expect(o('# A\n```\n## no\n```\n## B')).toEqual(['A', 'B']);
    expect(o('# A\n````\n```\n## no\n```\n````\n## B')).toEqual(['A', 'B']);
    expect(o('# A\n~~~\n```\n## no\n~~~\n## B')).toEqual(['A', 'B']);
    expect(o('# A\n```\n~~~\n## no\n```\n## B')).toEqual(['A', 'B']);
    expect(o('# A\n~~~~\n~~~\n## no\n~~~~\n## B')).toEqual(['A', 'B']);
    expect(o('# A\n```js x\n## no\n```\n## B')).toEqual(['A', 'B']);
    expect(o('```\r\n## no\r\n```\r\n## B')).toEqual(['B']);
    // apertura con ` en la info no es fence
    expect(o('``` a`b\n## si')).toEqual(['si']);
  });
  it('fenceStep', () => {
    expect(fenceStep('', '~~~x')).toEqual({ fence: '~~~', isFence: true });
    expect(fenceStep('~~~', '```')).toEqual({ fence: '~~~', isFence: false });
    expect(fenceStep('~~~', '~~~~')).toEqual({ fence: '', isFence: true });
    expect(fenceStep('~~~~', '~~~')).toEqual({ fence: '~~~~', isFence: false });
  });
});

describe('activeMarks: rendimiento', () => {
  it('«**a» × 30000 no es cuadrático', () => {
    const s = '**a'.repeat(30000);
    const t0 = performance.now();
    activeMarks(s, 5);
    expect(performance.now() - t0).toBeLessThan(250);
  });
});
