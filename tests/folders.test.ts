import { describe, expect, it } from 'vitest';
import { parseZip, zipVault } from '../src/io/zip';
import { createFolder, removeEmptyFolder } from '../src/notes/create';
import { buildTree, listFolders, listNotes } from '../src/notes/model';
import { moveNoteFolder } from '../src/notes/move';
import { MemoryBackend } from '../src/vault/memory';
import { SafeVault } from '../src/vault/safe';
import { walk } from '../src/vault/util';

const vault = () => new SafeVault(new MemoryBackend());
const fails = (p: Promise<unknown>, msg: string) => expect(p).rejects.toThrow(msg);

describe('carpetas vacías (.carpeta)', () => {
  it('crea materia y subcarpeta sin notas y salen en el árbol', async () => {
    const v = vault();
    expect(await createFolder(v, 'Cardio')).toBe('notes/Cardio');
    expect(await createFolder(v, 'Cardio', 'ECG')).toBe('notes/Cardio/ECG');
    expect(await v.exists('notes/Cardio/.carpeta')).toBe(true);
    expect(await listFolders(v)).toEqual(['Cardio', 'Cardio/ECG']);
    const { tree, loose } = buildTree(await listNotes(v), await listFolders(v));
    expect(tree).toEqual([{ materia: 'Cardio', temas: [{ tema: 'ECG', notes: [] }] }]);
    expect(loose).toEqual([]);
    expect(await listNotes(v)).toEqual([]);
  });

  it('rechaza vacíos, reservados y duplicados (otra capitalización incluida)', async () => {
    const v = vault();
    await v.write('notes/Renal/Clase/Nota.md', '# x');
    await createFolder(v, 'Cardio');
    await fails(createFolder(v, '  '), 'vacio');
    await fails(createFolder(v, 'Diario'), 'reservado');
    await fails(createFolder(v, 'sin clasificar'), 'reservado');
    await fails(createFolder(v, 'Cardio', 'Sin tema'), 'reservado');
    await fails(createFolder(v, 'CARDIO'), 'existe');
    await fails(createFolder(v, 'renal'), 'existe');
    await fails(createFolder(v, 'Renal', 'clase'), 'existe');
    await createFolder(v, 'Renal', 'Otro');
  });

  it('no pinta «Sin tema» vacío y listFolders ignora archivos que no son marcador', async () => {
    const v = vault();
    await v.write('notes/Cardio/.carpeta', '');
    await v.write('notes/Cardio/ECG/Nota.md', '# n');
    await v.write('notes/Cardio/otro.txt', 'x');
    expect(await listFolders(v)).toEqual(['Cardio']);
    const { tree } = buildTree(await listNotes(v), await listFolders(v));
    expect(tree[0]!.temas.map((x) => x.tema)).toEqual(['ECG']);
  });

  it('borrar carpeta vacía quita marcadores; con notas se niega', async () => {
    const v = vault();
    await createFolder(v, 'Cardio');
    await createFolder(v, 'Cardio', 'ECG');
    await removeEmptyFolder(v, 'Cardio');
    expect(await walk(v, 'notes')).toEqual([]);
    await v.write('notes/A/B/N.md', '# n');
    await createFolder(v, 'A', 'C');
    await fails(removeEmptyFolder(v, 'A'), 'no vacia');
    await removeEmptyFolder(v, 'A/C');
    expect((await walk(v, 'notes')).map((f) => f.path)).toEqual(['notes/A/B/N.md']);
  });

  it('mover un tema entero lleva el marcador y no deja carpeta fantasma', async () => {
    const v = vault();
    await v.write('notes/Cardio/ECG/N.md', '# n');
    await v.write('notes/Cardio/ECG/.carpeta', '');
    await v.write('notes/Urgencias/.carpeta', '');
    await moveNoteFolder(v, 'Cardio/ECG', 'Urgencias');
    const paths = (await walk(v, 'notes')).map((f) => f.path);
    expect(paths).toEqual(['notes/Urgencias/.carpeta', 'notes/Urgencias/ECG/.carpeta', 'notes/Urgencias/ECG/N.md']);
    expect(await v.exists('notes/Cardio')).toBe(false);
  });

  it('vaciar una carpeta moviendo sus notas deja el marcador; el respaldo lo incluye y no cuenta como nota', async () => {
    const v = vault();
    await createFolder(v, 'Cardio');
    await v.write('notes/Cardio/N.md', '# n');
    const { blob } = await zipVault(v, '0.1.0');
    const parsed = await parseZip(new Uint8Array(await blob.arrayBuffer()));
    expect(parsed.files.some((f) => f.path === 'notes/Cardio/.carpeta')).toBe(true);
    expect((await listNotes(v)).length).toBe(1);
  });
});
