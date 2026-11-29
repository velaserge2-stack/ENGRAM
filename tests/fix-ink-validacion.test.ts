import { describe, expect, it } from 'vitest';
import { eraseArea, inkIssue, type Stroke } from '../src/ink/model';
import { annotsIssue, parseAnnots } from '../src/pdf/annots';
import { MAX_PAGES, parseDrawing } from '../src/ink/DrawingBlock';

const seg: Stroke = { id: 'a', tool: 'pen', color: '#000', size: 4, pts: [[0, 0, 0.5], [1, 0, 0.5]] };
describe('auditoría tinta/PDF', () => {
  it('eraseArea parte un segmento largo que cruza el círculo sin tocar extremos', () => {
    const d = eraseArea({ v: 1, strokes: [seg] }, [0.5, 0.01], 0.05);
    expect(d.strokes).toHaveLength(2);
  });
  it('páginas: Infinity/NaN/enorme se acotan', () => {
    expect(parseDrawing('{"paper":"rayado","pages":1e400,"strokes":[]}').pages).toBeUndefined();
    expect(parseDrawing('{"paper":"rayado","pages":99999,"strokes":[]}').pages).toBe(10_000);
    expect(parseDrawing('{"paper":"rayado","pages":"x","strokes":[]}').pages).toBeUndefined();
  });
  it('un cuaderno de 80 páginas no se trunca', () => {
    expect(MAX_PAGES).toBe(50);
    const d = parseDrawing('{"paper":"rayado","pages":80,"strokes":[]}');
    expect(d.pages).toBe(80);
    expect(JSON.parse(JSON.stringify(d)).pages).toBe(80);
  });
  it('annots conserva ts y size grandes; Infinity/NaN se normalizan', () => {
    const j = (ts: unknown) => JSON.stringify({ v: 1, pdf: { size: 2500000, hash: 'h' }, pages: { 1: { notes: [{ x: 0.1, y: 0.2, text: 'a', ts }], marks: [] } } });
    expect(annotsIssue(j(1764000000000))).toBeNull();
    const a = parseAnnots(j(1764000000000));
    expect(a.pdf?.size).toBe(2500000);
    expect(a.pages['1']!.notes[0]!.ts).toBe(1764000000000);
    expect(parseAnnots(j(1e400)).pages['1']!.notes[0]!.ts).toBe(0);
    expect(parseAnnots(j('x')).pages['1']!.notes[0]!.ts).toBe(0);
  });
  it('inkIssue distingue vacío, inválido y parcial', () => {
    expect(inkIssue('')).toBeNull();
    expect(inkIssue('basura')).toBe('invalid');
    expect(inkIssue('{"v":1}')).toBe('invalid');
    expect(inkIssue('{"strokes":[{"pts":[[1,"x",0]]}]}')).toBe('partial');
    expect(inkIssue(JSON.stringify({ strokes: [seg] }))).toBeNull();
  });
  it('annots: valida cada elemento y descarta solo los malformados', () => {
    const txt = JSON.stringify({ v: 1, pdf: null, pages: { 1: { rot: 0, ink: { strokes: [] }, marks: [{ id: 'm', kind: 'highlight', color: '#ff0', rects: [[0, 0, 1, 1]], text: 'x', ts: 1 }, { id: 'n', kind: 'zzz', rects: [] }, { id: 'o', kind: 'strike', color: '#f00', rects: [[0, 0, NaN, 1]] }], notes: [{ id: 's', x: 0.1, y: 0.2, text: 'hi', ts: 1 }, { x: 'a' }] } } });
    const a = parseAnnots(txt);
    expect(a.pages['1']!.marks).toHaveLength(1);
    expect(a.pages['1']!.notes).toHaveLength(1);
    expect(annotsIssue(txt)).toBe('partial');
    expect(annotsIssue('{no json')).toBe('invalid');
    expect(annotsIssue('')).toBeNull();
  });
});
