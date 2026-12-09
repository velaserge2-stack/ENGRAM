import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDeck } from '../src/cards/parse';
import { loadCollection } from '../src/data/collection';
import { moveCards, moveDeck } from '../src/data/move';
import { appendCard, resolveMedia } from '../src/data/ops';
import { diagramToSvg } from '../src/diagrams/export';
import { parseDiagram } from '../src/diagrams/parse';
import { type SqlJs } from '../src/io/apkg';
import { mapDeck } from '../src/io/apkgexport/map';
import { buildSched, cardIdMapOf } from '../src/io/apkgexport/sched';
import { buildApkg, crtOf } from '../src/io/apkgexport/write';
import { gather } from '../src/io/import';
import { deliver } from '../src/io/share';
import { buildZip, zipVault } from '../src/io/zip';
import { loadCtx } from '../src/chat/context';
import { clear as clearChat, getSessionOrigen } from '../src/chat/history';
import { applyProposal, buildCards, forgetProposals } from '../src/chat/proposal';
import { makeTools } from '../src/chat/tools';
import { makeWriteTools } from '../src/chat/tools-write';
import { installClipboardGuard, isNexusContent, NexusBlockedError } from '../src/lib/guard';
import { installNexusPkg, NEXUS_PATH, type NexusPkg } from '../src/lib/nexus';
import { BACKUP_PRE_NEXUS_PATH, MIGRATED_PATH, migrateNexusOrigin } from '../src/lib/nexus-migrate';
import { getInstallId, leerSello, sellar, tieneSello } from '../src/lib/seal';
import { duplicateBlock } from '../src/notes/format';
import { compatibleMarkdown, markdownToDocx, markdownToPdf } from '../src/notes/io';
import { findHits, tokenize } from '../src/notes/search';
import { applyReview, DEFAULT_PARAMS, newState, replay, scheduler } from '../src/srs/engine';
import { MemoryBackend } from '../src/vault/memory';
import { SafeVault } from '../src/vault/safe';
import { readText } from '../src/vault/util';

async function loadSql(): Promise<SqlJs> {
  const init = (await import('sql.js')).default as unknown as () => Promise<SqlJs>;
  return init();
}

describe('tests/nexus-seal.test.ts', () => {
  let vault: SafeVault;

  beforeEach(() => {
    vault = new SafeVault(new MemoryBackend());
    clearChat();
    forgetProposals();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. sellar / tieneSello / leerSello / getInstallId y búsquedas intactas', async () => {
    const id1 = await getInstallId(vault);
    expect(id1).toBeTruthy();
    expect(await getInstallId(vault)).toBe(id1);

    const raw = [
      '---',
      'titulo: Cardio',
      '---',
      '# Insuficiencia cardíaca',
      '',
      'La fracción de eyección reducida requiere IECA y betabloqueadores en dosis óptimas.',
      '',
      '```mermaid',
      'graph TD',
      '  A[Inicio] --> B[Fin]',
      '```',
      '',
      '$$',
      'CO = HR \\times SV',
      '$$',
      '',
      '| Fármaco | Dosis |',
      '| --- | --- |',
      '| Enalapril | 10 mg |',
      '',
      'Ver [[Shock]] y ![[ecg.png]].',
      '',
      'Q:: ¿Fármaco de primera línea en HFrEF? ^ab12c',
      'A:: IECA y betabloqueadores.',
    ].join('\n');

    const sealed = sellar(raw, id1);
    expect(tieneSello(sealed)).toBe(true);
    expect(leerSello(sealed)).toBe(id1);

    // Idempotencia y reemplazo de sello previo
    expect(sellar(sealed, id1)).toBe(sealed);
    const resealed = sellar(sealed, 'nx-otro-id-99');
    expect(leerSello(resealed)).toBe('nx-otro-id-99');

    // No contamina frontmatter, mermaid, $$...$$, tablas, enlaces ni ^id
    expect(sealed).toContain('```mermaid\ngraph TD\n  A[Inicio] --> B[Fin]\n```');
    expect(sealed).toContain('$$\nCO = HR \\times SV\n$$');
    expect(sealed).toContain('| Enalapril | 10 mg |');
    expect(sealed).toContain('[[Shock]]');
    expect(sealed).toContain('![[ecg.png]]');
    expect(sealed).toContain('^ab12c');
    expect(tieneSello('---\ntitulo: Cardio\n---')).toBe(false);

    // Detección con 1 sola ocurrencia / fragmento corto
    const para = sealed.split('\n').find((l) => l.includes('fracción'))!;
    expect(tieneSello(para)).toBe(true);
    expect(leerSello(para)).toBe(id1);

    // Búsquedas siguen encontrando términos en texto sellado
    expect(findHits(sealed, 'betabloqueadores').length).toBeGreaterThanOrEqual(1);
    expect(tokenize(para)).toContain('fraccion');
  });

  it('2. installNexusPkg + migrateNexusOrigin con respaldo previo e idempotencia', async () => {
    const pngMagic = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await vault.write('notes/propia.md', '---\ntags: [personal]\n---\nMi nota personal.\n');
    await vault.write('notes/nexus-previa.md', '---\ntags: [pkg]\n---\nContenido previo de paquete nexus sin sellar.\n');
    await vault.write(
      NEXUS_PATH,
      JSON.stringify({
        pkg1: { id: 'pkg1', version: '1.0.0', installedAt: '2026-01-01T00:00:00.000Z', files: ['notes/nexus-previa.md'] },
      }),
    );

    const ran = await migrateNexusOrigin(vault, '1.0.0');
    expect(ran).toBe(true);
    expect(await vault.exists(MIGRATED_PATH)).toBe(true);
    expect(await vault.exists(BACKUP_PRE_NEXUS_PATH)).toBe(true);

    // Respaldo previo es un zip válido con el estado anterior
    const backupZip = unzipSync(await vault.read(BACKUP_PRE_NEXUS_PATH));
    expect(strFromU8(backupZip['notes/propia.md']!)).toContain('Mi nota personal.');
    expect(strFromU8(backupZip['notes/nexus-previa.md']!)).not.toContain('\u2063');

    // Propia marcada como 'propio', nexus marcada como 'nexus' + sellada
    const propiaText = await readText(vault, 'notes/propia.md');
    expect(parseDeck(propiaText).origen).toBe('propio');
    expect(tieneSello(propiaText)).toBe(false);

    const nexusText = await readText(vault, 'notes/nexus-previa.md');
    expect(parseDeck(nexusText).origen).toBe('nexus');
    expect(tieneSello(nexusText)).toBe(true);

    // Idempotente en segunda apertura
    expect(await migrateNexusOrigin(vault, '1.0.0')).toBe(false);

    // Instalar nuevo paquete Nexus sella texto pero no binarios
    const zipBytes = await buildZip(
      [
        { path: 'decks/cardio.md', data: new TextEncoder().encode('# Cardio\nQ:: ¿Normal?\nA:: 60-100 lpm ^c0001\n') },
        { path: 'media/ecg.png', data: pngMagic },
      ],
      '1.0.0',
    );
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => zipBytes.buffer }));
    const pkg: NexusPkg = {
      id: 'cardio',
      title: 'Cardio',
      subject: 'Med',
      summary: 'Test',
      version: '1.0.0',
      sizeBytes: zipBytes.length,
      url: 'https://example.com/cardio.zip',
      counts: { notes: 0, cards: 1, questions: 0, events: 0 },
    };
    await installNexusPkg(vault, pkg);
    const deckText = await readText(vault, 'decks/cardio.md');
    expect(parseDeck(deckText).origen).toBe('nexus');
    expect(tieneSello(deckText)).toBe(true);
    expect(await vault.read('media/ecg.png')).toEqual(pngMagic);
  });

  it('3. bloqueo completo al exportar / importar contenido Nexus', async () => {
    const id = await getInstallId(vault);
    const sealedNote = sellar('---\norigen: nexus\n---\n# Nota Nexus\nTexto protegido de medicina.\n', id);
    const sealedDeck = sellar('---\ndeck: Cardio\norigen: nexus\ntags: [cardio]\n---\nQ:: Pregunta Nexus\nA:: Respuesta ^nx001\n', id);

    await vault.write('notes/nx.md', sealedNote);
    await vault.write('decks/nx.md', sealedDeck);

    expect(() => mapDeck('Cardio', parseDeck(sealedDeck))).toThrow(NexusBlockedError);
    await expect(zipVault(vault, '1.0.0')).rejects.toThrow(NexusBlockedError);
    expect(() => compatibleMarkdown(sealedNote, { links: false, colors: 'keep' })).toThrow(NexusBlockedError);
    await expect(markdownToDocx(sealedNote, 'NX', async () => null)).rejects.toThrow(NexusBlockedError);
    await expect(markdownToPdf(sealedNote, 'NX', async () => null)).rejects.toThrow(NexusBlockedError);

    const diag = parseDiagram(sellar('[Nodo protegido] --> [Otro]', id), 'diagrama').doc;
    expect(() => diagramToSvg(diag)).toThrow(NexusBlockedError);

    const file = new File([sealedNote], 'nx.md', { type: 'text/markdown' });
    await expect(deliver(file)).rejects.toThrow(NexusBlockedError);

    const g = await gather([{ name: 'nx.md', bytes: async () => new TextEncoder().encode(sealedNote) }]);
    expect(g.files).toHaveLength(0);
    expect(g.warnings.length).toBeGreaterThan(0);
  });

  it('4. export propio (.apkg directo con FSRS + IO + tags + notas sin ^id + resolveMedia index) OK', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    await vault.write('media/sub/diagrama.png', png);

    const ownDeck = [
      '---',
      'deck: Anatomía',
      'origen: propio',
      'tags: [Neuro, Pares Craneales]',
      '---',
      'Q:: ¿Par craneal III?',
      'A:: Oculomotor ^an001',
      '',
      'Q:: Sin identificador previo',
      'A:: Respuesta directa',
      '',
      'IO: ![[diagrama.png]]',
      '<!-- io: 10,20,30,40;50,60,15,25 --> ^an002',
    ].join('\n');
    await vault.write('decks/anatomia.md', ownDeck);

    // resolveMedia con índice encuentra media/sub/diagrama.png
    const mediaIdx = new Map([['diagrama.png', 'media/sub/diagrama.png']]);
    expect(await resolveMedia(vault, 'diagrama.png', mediaIdx)).toBe('media/sub/diagrama.png');

    const mapped = mapDeck('Anatomía', parseDeck(ownDeck), { used: new Set() });
    expect(mapped.skipped).toBe(0);
    expect(mapped.notes).toHaveLength(3); // incluye la nota sin ^id
    expect(mapped.notes[0]!.tags).toEqual(['Neuro', 'Pares_Craneales']);
    const ioNote = mapped.notes.find((n) => n.io)!;
    expect(ioNote.fields[1]).toContain('10,20,30,40;50,60,15,25');

    const cardIds = cardIdMapOf([mapped]);
    const t0 = 1_750_000_000_000;
    const f = scheduler(DEFAULT_PARAMS);
    const st = newState(t0);
    const logEntry = applyReview(f, st, 'an001', 3, t0, 3500);
    const { sched, revlog } = buildSched({ log: [logEntry], states: replay([logEntry], DEFAULT_PARAMS) }, cardIds, crtOf(t0 + 86_400_000));

    const SQL = await loadSql();
    const out = await buildApkg({
      SQL,
      decks: [mapped],
      readMedia: async (orig) => {
        const p = await resolveMedia(vault, orig, mediaIdx);
        return p ? vault.read(p) : undefined;
      },
      sched,
      revlog,
      now: t0,
    });

    expect(out.stats.notes).toBe(3);
    expect(out.stats.skipped).toBe(0);
    expect(out.stats.revlog).toBe(1);
    expect(out.stats.media).toBe(1);

    const z = unzipSync(out.bytes);
    expect(z['collection.anki2']).toBeDefined();
    const db = new SQL.Database(z['collection.anki2']!);
    const colTags = JSON.parse(String(db.exec('SELECT tags FROM col')[0]!.values[0]![0])) as Record<string, number>;
    const noteTags = db.exec('SELECT tags FROM notes').flatMap((r) => r.values.map((v) => String(v[0])));
    const revCount = db.exec('SELECT count(*) FROM revlog')[0]!.values[0]![0];
    db.close();
    expect(colTags).toEqual({ Neuro: 0, Pares_Craneales: 0 });
    expect(noteTags.every((t) => t.includes('Neuro') && t.includes('Pares_Craneales'))).toBe(true);
    expect(revCount).toBe(1);
  });

  it('5. duplicar o mover contenido Nexus a propio falla', async () => {
    const id = await getInstallId(vault);
    const sealedLine = sellar('Contenido Nexus que no se puede duplicar.', id);
    expect(() => duplicateBlock([sealedLine], 0)).toThrow(NexusBlockedError);

    const nxDeck = sellar('---\ndeck: A-Nexus\norigen: nexus\n---\nQ:: Uno\nA:: Dos ^nx010\n', id);
    const nxSub = sellar('---\ndeck: Shared\norigen: nexus\n---\nQ:: Sub\nA:: Sub ^nx011\n', id);
    const ownDeck = '---\ndeck: Shared\norigen: propio\n---\nQ:: Tres\nA:: Cuatro ^nx010\n';
    await vault.write('decks/a-nx.md', nxDeck);
    await vault.write('decks/sub/shared.md', nxSub);
    await vault.write('decks/shared.md', ownDeck);

    const col = await loadCollection(vault, DEFAULT_PARAMS);
    const dNxSub = col.decks.find((d) => d.path === 'decks/sub/shared.md')!;
    const dOwn = col.decks.find((d) => d.path === 'decks/shared.md')!;

    await expect(moveCards(vault, col, ['nx010'], dOwn, 'duplicate')).rejects.toThrow(NexusBlockedError);
    await expect(moveCards(vault, col, ['nx011'], dOwn, 'skip')).rejects.toThrow(NexusBlockedError);
    await expect(moveDeck(vault, col, dNxSub, '', 'merge')).rejects.toThrow(NexusBlockedError);
  });

  it('6. copiar fragmento sellado (DOM/clipboard y pegado a nota propia) falla al copiar o exportar', async () => {
    const id = await getInstallId(vault);
    const sealed = sellar('---\norigen: nexus\n---\nFragmento clínico exclusivo de Nexus sobre estenosis aórtica.', id);
    const fragment = sealed.split('\n').find((l) => l.includes('Fragmento'))!;

    // Simular interceptor global de navigator.clipboard.writeText
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    const prevNav = globalThis.navigator;
    vi.stubGlobal('navigator', { ...prevNav, clipboard: { writeText: writeTextMock } });
    const blockedMsgs: string[] = [];
    const origDoc = globalThis.document;
    const listeners = new Map<string, EventListener>();
    vi.stubGlobal('document', {
      addEventListener: (ev: string, fn: EventListener) => listeners.set(ev, fn),
      removeEventListener: (ev: string) => listeners.delete(ev),
      activeElement: null,
    });
    const unguard = installClipboardGuard((m) => blockedMsgs.push(m));
    try {
      await expect(navigator.clipboard.writeText(fragment)).rejects.toThrow(NexusBlockedError);
      expect(blockedMsgs.length).toBe(1);
      await expect(navigator.clipboard.writeText('Texto propio normal')).resolves.toBeUndefined();
      expect(writeTextMock).toHaveBeenCalledWith('Texto propio normal');
    } finally {
      unguard();
      vi.stubGlobal('document', origDoc);
    }

    // Incluso si el fragmento termina en una nota propia, tieneSello lo detecta y bloquea export
    const propiaConFragmento = `---\nfecha: 2026-01-01\norigen: propio\n---\n# Mi nota\n${fragment}\n`;
    expect(isNexusContent(propiaConFragmento)).toBe(true);
    expect(() => compatibleMarkdown(propiaConFragmento, { links: false, colors: 'keep' })).toThrow(NexusBlockedError);
  });

  it('7. editar texto sellado conserva origen nexus y exportar falla', async () => {
    const id = await getInstallId(vault);
    const deckPath = 'decks/cardio-edit.md';
    const initial = sellar('---\ndeck: Cardio\norigen: nexus\n---\nQ:: Pregunta base\nA:: Respuesta base ^ed001\n', id);
    await vault.write(deckPath, initial);

    await appendCard(vault, deckPath, 'Q:: Tarjeta editada por el usuario\nA:: Nuevo detalle', null);
    const edited = await readText(vault, deckPath);
    expect(parseDeck(edited).origen).toBe('nexus');
    expect(tieneSello(edited)).toBe(true);
    expect(isNexusContent(edited)).toBe(true);
    expect(() => mapDeck('Cardio', parseDeck(edited))).toThrow(NexusBlockedError);
  });

  it('8. Chat IA desde fuente Nexus hereda origen: nexus, sella al aplicar y bloquea export', async () => {
    const id = await getInstallId(vault);
    const nxNote = sellar('---\norigen: nexus\n---\n# Fisiología Renal\nLa tasa de filtración glomerular normal es 120 mL/min.\n', id);
    await vault.write('notes/Renal.md', nxNote);

    const sources: { tipo: 'nota' | 'pdf'; ruta: string; titulo: string; pagina?: number; origen?: 'nexus' | 'propio' }[] = [];
    const ctxLoaded = await loadCtx({ vault, col: null }, { kind: 'nota', ref: 'notes/Renal.md' }, sources);
    expect(ctxLoaded).not.toBeNull();
    expect(sources[0]?.origen).toBe('nexus');
    expect(getSessionOrigen()).toBe('nexus');

    // También vía makeTools(leer_nota) en una sesión limpia
    clearChat();
    expect(getSessionOrigen()).toBe('propio');
    const sources2: typeof sources = [];
    const tools = makeTools({ vault, col: null, today: '2026-12-09', sources: sources2 });
    const leerNota = tools.leer_nota as unknown as { execute: (a: { ruta: string }, c: { toolCallId: string; messages: never[] }) => Promise<unknown> };
    await leerNota.execute({ ruta: 'notes/Renal.md' }, { toolCallId: 't1', messages: [] });
    expect(getSessionOrigen()).toBe('nexus');

    // Crear nota y tarjetas con WriteTools -> propuestas heredan origen: 'nexus'
    const proposed: Parameters<typeof applyProposal>[2][] = [];
    const wtools = makeWriteTools({
      vault,
      col: null,
      today: '2026-12-09',
      sources: sources2,
      allowed: () => true,
      propose: (p) => proposed.push(p),
    });

    const crearNota = wtools.crear_nota as unknown as { execute: (a: { titulo: string; contenido: string }, c: { toolCallId: string; messages: never[] }) => Promise<unknown> };
    await crearNota.execute(
      { titulo: 'Resumen Renal IA', contenido: 'La TFG depende de la presión hidrostática glomerular.' },
      { toolCallId: 't2', messages: [] },
    );
    expect(proposed).toHaveLength(1);
    expect(proposed[0]!.origen).toBe('nexus');

    await applyProposal(vault, null, proposed[0]!, 9001);
    const writtenNote = await readText(vault, proposed[0]!.destino);
    expect(parseDeck(writtenNote).origen).toBe('nexus');
    expect(tieneSello(writtenNote)).toBe(true);
    expect(() => compatibleMarkdown(writtenNote, { links: false, colors: 'keep' })).toThrow(NexusBlockedError);

    // También tarjetas desde buildCards heredan al aplicarse
    const cardProp = buildCards(null, 'Renal IA', [{ pregunta: '¿TFG normal?', respuesta: '120 mL/min' }]);
    if ('error' in cardProp) throw new Error(cardProp.error);
    cardProp.origen = 'nexus';
    await applyProposal(vault, null, cardProp, 9002);
    const writtenDeck = await readText(vault, cardProp.destino);
    expect(parseDeck(writtenDeck).origen).toBe('nexus');
    expect(tieneSello(writtenDeck)).toBe(true);
    expect(() => mapDeck('Renal IA', parseDeck(writtenDeck))).toThrow(NexusBlockedError);
  });
});
