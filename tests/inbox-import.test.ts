import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { applyPlan, buildPlan, gather, type IncomingFile, placeLoose, undoImport } from '../src/io/import';
import { MemoryBackend } from '../src/vault/memory';
import { SafeVault } from '../src/vault/safe';
import { readText, walk } from '../src/vault/util';

const inc = (name: string, data: string | Uint8Array): IncomingFile => ({
  name,
  bytes: async () => (typeof data === 'string' ? strToU8(data) : data),
});

const VALID_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const VALID_PDF = strToU8('%PDF-1.4\n%%EOF\n');

describe('inbox import', () => {
  it('placeLoose clasifica notas, mazos, bancos, exámenes, calendario, media y docs', () => {
    expect(placeLoose('apunte.md', strToU8('# Apunte'))).toBe('notes/apunte.md');
    expect(placeLoose('sub/tema.markdown', strToU8('texto'))).toBe('notes/sub/tema.md');
    expect(placeLoose('mazo.md', strToU8('---\ndeck: Cardio\n---\n'))).toBe('decks/mazo.md');
    expect(placeLoose('banco.md', strToU8('---\nbanco: MIR 2025\n---\n'))).toBe('exams-bank/banco.md');
    expect(placeLoose('parcial.md', strToU8('---\nexamen: Parcial\nfecha: 2026-06-01\n---\n'))).toBe('exams/parcial.md');
    expect(placeLoose('sin-fecha.md', strToU8('---\nexamen: Parcial\n---\n'))).toBe('notes/sin-fecha.md');
    expect(placeLoose('carpeta/eventos.ics', strToU8('BEGIN:VCALENDAR\nEND:VCALENDAR\n'))).toBe('calendar/eventos.ics');
    expect(placeLoose('img/a.png', new Uint8Array())).toBe('media/a.png');
    expect(placeLoose('audio/b.mp3', new Uint8Array())).toBe('media/b.mp3');
    expect(placeLoose('img/c.avif', new Uint8Array())).toBe('media/c.avif');
    expect(placeLoose('img/d.bmp', new Uint8Array())).toBe('media/d.bmp');
    expect(placeLoose('audio/e.aac', new Uint8Array())).toBe('media/e.aac');
    expect(placeLoose('lecturas/guia.pdf', new Uint8Array())).toBe('docs/lecturas/guia.pdf');
    expect(placeLoose('plan.docx', new Uint8Array())).toBe('docs/plan.docx');
    expect(placeLoose('tabla.csv', new Uint8Array())).toBe('docs/tabla.csv');
  });

  it('zip mezclado se descomprime, clasifica por carpeta y undoImport revierte limpiamente', async () => {
    const zip = zipSync({
      'nota.md': strToU8('# Nota'),
      'mazo.md': strToU8('---\ndeck: Farmaco\n---\nQ:: a\nA:: b\n'),
      'examen.md': strToU8('---\nexamen: Final\nfecha: 2026-07-10\n---\n'),
      'banco.md': strToU8('---\nbanco: ENARM\n---\n'),
      'agenda.ics': strToU8('BEGIN:VCALENDAR\nEND:VCALENDAR\n'),
      'foto.png': VALID_PNG,
      'manual.pdf': VALID_PDF,
    });

    const v = new SafeVault(new MemoryBackend());
    await v.write('notes/previa.md', 'intacta');

    const g = await gather([inc('lote.zip', zip)]);
    expect(g.warnings).toEqual([]);
    const plan = await buildPlan(v, g.files);
    expect(plan.map((p) => p.path)).toEqual([
      'calendar/agenda.ics',
      'decks/mazo.md',
      'docs/manual.pdf',
      'exams-bank/banco.md',
      'exams/examen.md',
      'media/foto.png',
      'notes/nota.md',
    ]);

    const res = await applyPlan(v, plan, () => 'replace');
    expect(res.written.slice().sort()).toEqual([
      'calendar/agenda.ics',
      'decks/mazo.md',
      'docs/manual.pdf',
      'exams-bank/banco.md',
      'exams/examen.md',
      'media/foto.png',
      'notes/nota.md',
    ]);
    expect(await readText(v, 'notes/nota.md')).toBe('# Nota');
    expect(await v.read('media/foto.png')).toEqual(VALID_PNG);
    expect(await v.read('docs/manual.pdf')).toEqual(VALID_PDF);

    await undoImport(v, res);
    expect((await walk(v)).map((f) => f.path)).toEqual(['notes/previa.md']);
    expect(await readText(v, 'notes/previa.md')).toBe('intacta');
  });
});
