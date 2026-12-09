/**
 * Nexus: catálogo e instalador de paquetes educativos (.zip) en la bóveda.
 * Registro persistido en `.app/nexus.json` con archivos instalados por paquete.
 */
import { applyPlan, buildPlan, gather } from '../io/import';
import { batch } from '../vault/safe';
import type { VaultAdapter } from '../vault/types';
import { readTextOr } from '../vault/util';

export const NEXUS_PATH = '.app/nexus.json';
/** Calendario propio del usuario: ningún paquete puede borrarlo; solo se limpia si es 100 % de un paquete antiguo. */
const OWN_CAL = 'calendar/estudio.ics';
const PKG_UID = /^(engrama-(plan|integrado)-|fisiologia-)/;
async function isPackageCalendar(vault: VaultAdapter): Promise<boolean> {
  const uids = [...(await readTextOr(vault, OWN_CAL, '')).matchAll(/^UID:(\S+)/gm)].map((m) => m[1]!);
  return uids.length > 0 && uids.every((u) => PKG_UID.test(u));
}

export interface NexusCounts {
  notes: number;
  cards: number;
  questions: number;
  events: number;
}

export interface NexusPkg {
  id: string;
  title: string;
  subject: string;
  summary: string;
  version: string;
  sizeBytes: number;
  url: string;
  counts: NexusCounts;
}

export interface InstalledPkg {
  id: string;
  version: string;
  installedAt: string;
  files: string[];
}

export type NexusRegistry = Record<string, InstalledPkg>;
export type PkgStatus = 'available' | 'installed' | 'update';

export type NexusProgress = {
  phase: 'downloading' | 'installing';
  done: number;
  total: number;
};

const aborted = () => new DOMException('Aborted', 'AbortError');

export async function readNexus(vault: VaultAdapter): Promise<NexusRegistry> {
  const raw = await readTextOr(vault, NEXUS_PATH, '');
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as NexusRegistry) : {};
  } catch {
    return {};
  }
}

export async function writeNexus(vault: VaultAdapter, reg: NexusRegistry): Promise<void> {
  await vault.write(NEXUS_PATH, JSON.stringify(reg, null, 2));
}

export function pkgStatus(pkg: NexusPkg, reg: NexusRegistry): PkgStatus {
  const cur = reg[pkg.id];
  if (!cur) return 'available';
  return cur.version === pkg.version ? 'installed' : 'update';
}

export async function fetchCatalog(url = 'nexus/catalog.json', signal?: AbortSignal): Promise<NexusPkg[]> {
  const res = await fetch(url, { signal, cache: 'no-store' });
  if (!res.ok) throw new Error(`Error al cargar el catálogo (HTTP ${res.status})`);
  const data: unknown = await res.json();
  if (Array.isArray(data)) return data as NexusPkg[];
  if (data && typeof data === 'object' && Array.isArray((data as { packages?: unknown }).packages)) {
    return (data as { packages: NexusPkg[] }).packages;
  }
  throw new Error('Formato de catálogo inválido');
}

export async function installNexusPkg(
  vault: VaultAdapter,
  pkg: NexusPkg,
  opts?: {
    signal?: AbortSignal;
    onProgress?: (p: NexusProgress) => void;
  },
): Promise<InstalledPkg> {
  const signal = opts?.signal;
  const onProgress = opts?.onProgress;
  if (signal?.aborted) throw aborted();

  const res = await fetch(pkg.url, { signal });
  if (!res.ok) throw new Error(`Error al descargar ${pkg.id} (HTTP ${res.status})`);

  onProgress?.({ phase: 'downloading', done: 0, total: pkg.sizeBytes });
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (signal?.aborted) throw aborted();
  onProgress?.({ phase: 'downloading', done: bytes.length, total: bytes.length || pkg.sizeBytes });

  const gathered = await gather([{ name: `${pkg.id}.zip`, bytes: async () => bytes }]);
  if (signal?.aborted) throw aborted();
  if (!gathered.files.length && gathered.warnings.length) {
    throw new Error(gathered.warnings[0]);
  }

  const plan = await buildPlan(vault, gathered.files);
  if (signal?.aborted) throw aborted();

  const applyRes = await applyPlan(vault, plan, () => 'replace', {
    signal,
    onProgress: (done, total) => onProgress?.({ phase: 'installing', done, total }),
  });
  if (signal?.aborted) throw aborted();

  const reg = await readNexus(vault);
  const prev = reg[pkg.id];
  if (prev) {
    const keep = new Set([...applyRes.written, ...applyRes.skipped]);
    for (const [k, other] of Object.entries(reg)) {
      if (k !== pkg.id) for (const f of other.files) keep.add(f);
    }
    const wrote = new Set(applyRes.written);
    const legacyCal = prev.files.includes(OWN_CAL) && !wrote.has(OWN_CAL) && (await isPackageCalendar(vault));
    const orphans = prev.files.filter((f) => (f === OWN_CAL ? legacyCal : !keep.has(f)));
    if (orphans.length) {
      await batch(vault, async (tx) => {
        for (const f of orphans) await tx.remove(f);
      });
    }
  }

  const entry: InstalledPkg = {
    id: pkg.id,
    version: pkg.version,
    installedAt: new Date().toISOString(),
    files: [...new Set([...applyRes.written, ...applyRes.skipped])],
  };
  reg[pkg.id] = entry;
  await writeNexus(vault, reg);
  return entry;
}

export async function removeNexusPkg(vault: VaultAdapter, id: string): Promise<void> {
  const reg = await readNexus(vault);
  const cur = reg[id];
  if (!cur) return;

  const keep = new Set<string>();
  for (const [k, other] of Object.entries(reg)) {
    if (k !== id) for (const f of other.files) keep.add(f);
  }

  const delCal = cur.files.includes(OWN_CAL) && !keep.has(OWN_CAL) && (await isPackageCalendar(vault));
  const toDelete = cur.files.filter((f) => (f === OWN_CAL ? delCal : !keep.has(f)));
  if (toDelete.length) {
    await batch(vault, async (tx) => {
      for (const f of toDelete) await tx.remove(f);
    });
  }

  delete reg[id];
  await writeNexus(vault, reg);
}
