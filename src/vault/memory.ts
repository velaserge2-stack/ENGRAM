import { basename, normalizePath } from './paths';
import { t } from '../i18n';
import { type FileStat, type VaultAdapter, VaultError } from './types';
import { CHUNK, checksum, FNV_INIT, fnvHex, fnvUpdate, toBytes } from './util';
import type { BlobWriteOptions } from './types';

/** Backend en memoria: pruebas y "modo temporal" cuando OPFS no está disponible. */
export class MemoryBackend implements VaultAdapter {
  readonly kind = 'memory' as const;
  private files = new Map<string, { data: Uint8Array; mtime: number }>();
  private dirs = new Set<string>();

  async list(path: string): Promise<FileStat[]> {
    const dir = normalizePath(path);
    const prefix = dir ? dir + '/' : '';
    const seen = new Map<string, FileStat>();
    for (const [p, f] of this.files) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      const i = rest.indexOf('/');
      const name = i < 0 ? rest : rest.slice(0, i);
      const child = prefix + name;
      if (seen.has(child)) continue;
      seen.set(
        child,
        i < 0
          ? { path: child, name, kind: 'file', size: f.data.length, mtime: f.mtime }
          : { path: child, name, kind: 'dir', size: 0, mtime: 0 },
      );
    }
    for (const d of this.dirs) {
      if (d.startsWith(prefix) && d !== dir && !d.slice(prefix.length).includes('/') && !seen.has(d)) {
        seen.set(d, { path: d, name: basename(d), kind: 'dir', size: 0, mtime: 0 });
      }
    }
    return [...seen.values()];
  }

  async read(path: string): Promise<Uint8Array> {
    const f = this.files.get(normalizePath(path));
    if (!f) throw new VaultError(t('vault.err_not_found', { path }), 'not-found', path);
    return f.data.slice();
  }

  async readMany(paths: string[]): Promise<Uint8Array[]> {
    return Promise.all(paths.map((p) => this.read(p)));
  }

  async appendAt(path: string, data: Uint8Array, at: number, sep = false): Promise<boolean> {
    const p = normalizePath(path);
    const prev = this.files.get(p)?.data ?? new Uint8Array();
    if (at > prev.length) throw new VaultError(t('vault.err_offset', { path }), 'io', path);
    const add = sep && at > 0 && prev[at - 1] !== 10;
    const out = new Uint8Array(at + (add ? 1 : 0) + data.length);
    out.set(prev.subarray(0, at));
    if (add) out[at] = 10;
    out.set(data, at + (add ? 1 : 0));
    this.files.set(p, { data: out, mtime: Date.now() });
    return add;
  }

  async write(path: string, data: Uint8Array | string): Promise<void> {
    const p = normalizePath(path);
    if (!p) throw new VaultError(t('vault.err_empty_path'), 'invalid-path');
    if ((await this.stat(p))?.kind === 'dir') throw new VaultError(t('vault.err_dir', { path }), 'io', path); // como HandleFS
    this.files.set(p, { data: toBytes(data).slice(), mtime: Date.now() });
  }

  async create(path: string, data: Uint8Array): Promise<boolean> {
    const p = normalizePath(path);
    if (!p) throw new VaultError(t('vault.err_empty_path'), 'invalid-path');
    if (await this.stat(p)) return false;
    this.files.set(p, { data: data.slice(), mtime: Date.now() });
    return true;
  }

  async remove(path: string): Promise<void> {
    const p = normalizePath(path);
    this.files.delete(p);
    for (const k of [...this.files.keys()]) if (k.startsWith(p + '/') || p === '') this.files.delete(k);
    for (const d of [...this.dirs]) if (d === p || d.startsWith(p + '/') || p === '') this.dirs.delete(d);
  }

  async move(from: string, to: string): Promise<void> {
    const a = normalizePath(from);
    const b = normalizePath(to);
    if (a === b) {
      if (!(await this.exists(a))) throw new VaultError(t('vault.err_not_found', { path: from }), 'not-found', from);
      return;
    }
    const f = this.files.get(a);
    if (f) {
      this.files.set(b, f);
      this.files.delete(a);
      return;
    }
    let moved = false;
    for (const [k, v] of [...this.files]) {
      if (k.startsWith(a + '/')) {
        this.files.set(b + k.slice(a.length), v);
        this.files.delete(k);
        moved = true;
      }
    }
    if (!moved) throw new VaultError(t('vault.err_not_found', { path: from }), 'not-found', from);
  }

  /** Por trozos como los demás (pruebas de cancelación y de corte a mitad). `failAfter`: simula un corte. */
  failAfter: number | null = null;
  async writeBlob(path: string, blob: Blob, opts: BlobWriteOptions = {}): Promise<{ size: number; hash: string }> {
    const p = normalizePath(path);
    const out = new Uint8Array(blob.size);
    let h = FNV_INIT, at = 0;
    while (at < blob.size) {
      if (opts.signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
      if (this.failAfter !== null && at >= this.failAfter) {
        this.files.set(p, { data: out.slice(0, at), mtime: Date.now() }); // el disco quedó a medias
        throw new VaultError('Corte simulado', 'io', p);
      }
      const b = new Uint8Array(await blob.slice(at, at + CHUNK).arrayBuffer());
      out.set(b, at);
      h = fnvUpdate(h, b);
      at += b.length;
      opts.onProgress?.(at, blob.size);
    }
    this.files.set(p, { data: out, mtime: Date.now() });
    return { size: at, hash: fnvHex(h) };
  }
  async hash(path: string): Promise<{ size: number; hash: string }> {
    const d = (await this.read(path));
    return { size: d.length, hash: checksum(d) };
  }
  async file(path: string): Promise<File> {
    const d = this.files.get(normalizePath(path));
    if (!d) throw new VaultError(t('vault.err_not_found', { path }), 'not-found', path);
    return new File([d.data as BlobPart], basename(path));
  }

  async exists(path: string): Promise<boolean> {
    return (await this.stat(path)) !== null;
  }

  async stat(path: string): Promise<FileStat | null> {
    const p = normalizePath(path);
    if (p === '') return { path: '', name: '', kind: 'dir', size: 0, mtime: 0 };
    const f = this.files.get(p);
    if (f) return { path: p, name: basename(p), kind: 'file', size: f.data.length, mtime: f.mtime };
    if (this.dirs.has(p)) return { path: p, name: basename(p), kind: 'dir', size: 0, mtime: 0 };
    for (const k of this.files.keys()) if (k.startsWith(p + '/')) return { path: p, name: basename(p), kind: 'dir', size: 0, mtime: 0 };
    return null;
  }
}
