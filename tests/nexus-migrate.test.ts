import { describe, expect, it } from 'vitest';
import { parseDeck } from '../src/cards/parse';
import { loadCollection } from '../src/data/collection';
import { isExportable, parseZip } from '../src/io/zip';
import { normalizeOrigen, parseFrontmatter } from '../src/lib/frontmatter';
import { writeNexus } from '../src/lib/nexus';
import { BACKUP_PRE_NEXUS_PATH, MIGRATED_PATH, migrateNexusOrigin } from '../src/lib/nexus-migrate';
import { tieneSello } from '../src/lib/seal';
import { noteOrigen } from '../src/notes/model';
import { bankToDraft, draftToBank } from '../src/sim/draft';
import { parseBankMarkdown, serializeBank } from '../src/sim/parse';
import { DEFAULT_PARAMS } from '../src/srs/engine';
import { MemoryBackend } from '../src/vault/memory';
import { SafeVault } from '../src/vault/safe';
import { readText } from '../src/vault/util';

describe('F2 origen + migrateNexusOrigin', () => {
  it('normalizeOrigen, parseDeck, loadCollection, noteOrigen, Bank y Draft', async () => {
    expect(normalizeOrigen('nexus')).toBe('nexus');
    expect(normalizeOrigen('propio')).toBe('propio');
    expect(normalizeOrigen(undefined)).toBe('propio');
    expect(normalizeOrigen('otro')).toBe('propio');

    expect(parseDeck('---\norigen: nexus\n---\nQ:: a\nA:: b ^n0001\n').origen).toBe('nexus');
    expect(parseDeck('Q:: a\nA:: b ^p0001\n').origen).toBe('propio');

    expect(noteOrigen('---\norigen: nexus\n---\n# Nota')).toBe('nexus');
    expect(noteOrigen('# Sin frontmatter')).toBe('propio');

    const v = new SafeVault(new MemoryBackend());
    await v.write('decks/Nexus.md', '---\norigen: nexus\n---\nQ:: a\nA:: b ^n0001\n');
    await v.write('decks/Propio.md', 'Q:: c\nA:: d ^p0001\n');
    const col = await loadCollection(v, DEFAULT_PARAMS);
    expect(col.decks.find((d) => d.name === 'Nexus')?.origen).toBe('nexus');
    expect(col.decks.find((d) => d.name === 'Propio')?.origen).toBe('propio');

    const bNexus = parseBankMarkdown('---\nexamen: N\norigen: nexus\n---\n1. q\nA) a *\nB) b\n', 'N');
    expect(bNexus.origen).toBe('nexus');
    expect(serializeBank(bNexus)).toContain('origen: nexus');
    expect(draftToBank(bankToDraft(bNexus)).origen).toBe('nexus');

    const bPropio = parseBankMarkdown('---\nexamen: P\n---\n1. q\nA) a *\nB) b\n', 'P');
    expect(bPropio.origen).toBe('propio');
    expect(serializeBank(bPropio)).not.toContain('origen:');
  });

  it('isExportable excluye .app/backup-pre-nexus.zip', () => {
    expect(isExportable(BACKUP_PRE_NEXUS_PATH)).toBe(false);
    expect(isExportable('decks/a.md')).toBe(true);
  });

  it('migrateNexusOrigin es idempotente, respalda, sella nexus y marca propio', async () => {
    const v = new SafeVault(new MemoryBackend());
    await v.write('decks/nx.md', '# Nexus\nQ:: Pregunta de cardiología\nA:: Respuesta correcta ^nx001\n');
    await v.write('decks/mio.md', '# Mio\nQ:: Propia\nA:: Resp ^mi001\n');
    await v.write('notes/N1.md', '---\ntags: [a]\n---\n# Nota\nContenido propio');
    await v.write('notes/N2.md', '---\norigen: nexus\n---\n# Ya nexus');
    await v.write('exams-bank/b1.json', JSON.stringify({ nombre: 'Banco 1', preguntas: [] }));
    await v.write('exams/e1.json', JSON.stringify({ nombre: 'Examen 1', origen: 'nexus' }));
    await v.write('calendar/cal.ics', 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Guardia médica\nEND:VEVENT\nEND:VCALENDAR');

    await writeNexus(v, {
      pkg1: {
        id: 'pkg1',
        version: '1.0.0',
        installedAt: new Date().toISOString(),
        files: ['decks/nx.md', 'calendar/cal.ics'],
      },
    });

    const first = await migrateNexusOrigin(v, '0.2.0');
    expect(first).toBe(true);
    expect(await v.exists(BACKUP_PRE_NEXUS_PATH)).toBe(true);
    expect(await v.exists(MIGRATED_PATH)).toBe(true);

    // El respaldo contiene los datos previos sin el propio respaldo
    const backup = await parseZip(await v.read(BACKUP_PRE_NEXUS_PATH));
    expect(backup.files.some((f) => f.path === BACKUP_PRE_NEXUS_PATH)).toBe(false);
    expect(backup.files.some((f) => f.path === 'decks/mio.md')).toBe(true);

    // Nexus sellados y con origen: nexus
    const nxText = await readText(v, 'decks/nx.md');
    expect(parseFrontmatter(nxText).data.origen).toBe('nexus');
    expect(tieneSello(nxText)).toBe(true);

    const calText = await readText(v, 'calendar/cal.ics');
    expect(calText).toContain('X-NEXUS-ORIGEN:nexus');
    expect(tieneSello(calText)).toBe(true);

    // Propios marcados con origen: propio sin tocar el que ya tenía origen: nexus
    expect(parseFrontmatter(await readText(v, 'decks/mio.md')).data.origen).toBe('propio');
    expect(parseFrontmatter(await readText(v, 'notes/N1.md')).data.origen).toBe('propio');
    expect(parseFrontmatter(await readText(v, 'notes/N2.md')).data.origen).toBe('nexus');

    const b1 = JSON.parse(await readText(v, 'exams-bank/b1.json')) as { origen?: string };
    expect(b1.origen).toBe('propio');
    const e1 = JSON.parse(await readText(v, 'exams/e1.json')) as { origen?: string };
    expect(e1.origen).toBe('nexus');

    const marker = JSON.parse(await readText(v, MIGRATED_PATH)) as { version: number; nexusCount: number; propioCount: number };
    expect(marker.version).toBe(1);
    expect(marker.nexusCount).toBe(2);
    expect(marker.propioCount).toBe(3);

    // Idempotente en la segunda llamada
    expect(await migrateNexusOrigin(v, '0.2.0')).toBe(false);
  });
});
