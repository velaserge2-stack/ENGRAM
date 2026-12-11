/**
 * Migración única y segura (F2) del campo `origen` y sello invisible en bóvedas existentes.
 * Crea un respaldo previo en `.app/backup-pre-nexus.zip` y registra el estado en `.app/nexus-migrated.json`.
 */
import { zipVault } from '../io/zip';
import type { VaultAdapter } from '../vault/types';
import { bytesEqual, readText, walk } from '../vault/util';
import { parseFrontmatter, setKeys } from './frontmatter';
import { applyNexusSealToFile, readNexus } from './nexus';
import { getInstallId, tieneSello } from './seal';

export const MIGRATED_PATH = '.app/nexus-migrated.json';
export const BACKUP_PRE_NEXUS_PATH = '.app/backup-pre-nexus.zip';

const ROOTS = ['decks', 'notes', 'templates', 'exams-bank', 'exams', 'calendar'] as const;
const TEXT_EXT_RE = /\.(md|markdown|json|ics|txt|csv)$/i;
const MD_EXT_RE = /\.(md|markdown)$/i;

export async function migrateNexusOrigin(vault: VaultAdapter, appVersion = '1.0.0'): Promise<boolean> {
  if (await vault.exists(MIGRATED_PATH)) return false;

  const { blob } = await zipVault(vault, appVersion, new Date(), undefined, { allowNexus: true });
  await vault.write(BACKUP_PRE_NEXUS_PATH, new Uint8Array(await blob.arrayBuffer()));

  const reg = await readNexus(vault);
  const nexusFiles = new Set<string>();
  for (const pkg of Object.values(reg)) {
    if (Array.isArray(pkg?.files)) {
      for (const f of pkg.files) nexusFiles.add(f);
    }
  }

  const installId = await getInstallId(vault);
  let nexusCount = 0;
  let propioCount = 0;

  for (const dir of ROOTS) {
    const files = await walk(vault, dir).catch(() => []);
    for (const f of files) {
      if (!TEXT_EXT_RE.test(f.path)) continue;
      if (nexusFiles.has(f.path)) {
        const bytes = await vault.read(f.path);
        const sealed = applyNexusSealToFile(f.path, bytes, installId);
        if (!bytesEqual(bytes, sealed)) {
          await vault.write(f.path, sealed);
          nexusCount++;
        }
        continue;
      }

      const text = await readText(vault, f.path);
      if (MD_EXT_RE.test(f.path)) {
        const { data } = parseFrontmatter(text);
        if (!tieneSello(text) && data.origen !== 'nexus' && data.origen !== 'propio') {
          await vault.write(f.path, setKeys(text, { origen: 'propio' }));
          propioCount++;
        }
      } else if (/\.json$/i.test(f.path) && (f.path.startsWith('exams-bank/') || f.path.startsWith('exams/'))) {
        if (!tieneSello(text)) {
          try {
            const parsed: unknown = JSON.parse(text);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              const obj = parsed as Record<string, unknown>;
              if (obj.origen === undefined) {
                await vault.write(f.path, JSON.stringify({ ...obj, origen: 'propio' }));
                propioCount++;
              }
            }
          } catch {
            /* JSON inválido: se omite */
          }
        }
      }
    }
  }

  await vault.write(
    MIGRATED_PATH,
    JSON.stringify({
      version: 1,
      migratedAt: new Date().toISOString(),
      nexusCount,
      propioCount,
    }),
  );
  return true;
}
