/** Validación preventiva en cliente: el tipo real se decide por magic bytes, no por extensión ni MIME declarado. */
export type Kind = 'png' | 'jpg' | 'webp' | 'gif' | 'pdf' | 'zip';

const MB = 1024 * 1024;
export const MAX_BYTES: Record<Kind, number> = { png: 50 * MB, jpg: 50 * MB, webp: 50 * MB, gif: 50 * MB, pdf: 1024 * MB, zip: 1024 * MB };

const at = (b: Uint8Array, o: number, s: number[]) => s.every((v, i) => b[o + i] === v);

/** Tipo real según la firma, o null si no es uno de los conocidos. */
export function sniff(b: Uint8Array): Kind | null {
  if (at(b, 0, [0x89, 0x50, 0x4e, 0x47])) return 'png';
  if (at(b, 0, [0xff, 0xd8, 0xff])) return 'jpg';
  if (at(b, 0, [0x52, 0x49, 0x46, 0x46]) && at(b, 8, [0x57, 0x45, 0x42, 0x50])) return 'webp';
  if (at(b, 0, [0x47, 0x49, 0x46, 0x38])) return 'gif';
  if (at(b, 0, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf';
  if (at(b, 0, [0x50, 0x4b, 3, 4])) return 'zip';
  return null;
}

/** `%PDF-` en los primeros 1024 B (los lectores admiten basura inicial). */
const hasPdf = (b: Uint8Array): boolean => {
  const n = Math.min(b.length, 1024) - 4;
  for (let i = 0; i < n; i++) if (at(b, i, [0x25, 0x50, 0x44, 0x46, 0x2d])) return true;
  return false;
};

/** Cuántos bytes iniciales hay que pasar a `mismatch`. */
export const HEAD = 1024;

/** Tipo que declara la extensión o el MIME (solo los que sabemos comprobar). */
export function declared(nameOrExt: string, mime = ''): Kind | null {
  const e = (/\.([a-z0-9]+)$/i.exec(nameOrExt)?.[1] ?? nameOrExt).toLowerCase();
  const m = /^image\/(png|jpeg|webp|gif)$/.exec(mime)?.[1];
  const k = m === 'jpeg' ? 'jpg' : m;
  const x = e === 'jpeg' ? 'jpg' : e;
  return ((k ?? x) as Kind) && (['png', 'jpg', 'webp', 'gif', 'pdf', 'zip'] as string[]).includes(k ?? x) ? ((k ?? x) as Kind) : null;
}

/** true si los bytes contradicen el tipo declarado o superan su tamaño máximo. Formatos no comprobables (HEIC, SVG…) pasan. */
export function mismatch(head: Uint8Array, size: number, nameOrExt: string, mime = ''): boolean {
  const d = declared(nameOrExt, mime);
  if (!d) return false;
  if (size > MAX_BYTES[d]) return true;
  const s = sniff(head);
  if (d === 'pdf') return !hasPdf(head);
  // imagen con firma de OTRA imagen (.png que es JPEG) se acepta; solo se rechaza lo que no es imagen conocida
  return d === 'zip' ? s !== 'zip' : !(s && s !== 'pdf' && s !== 'zip');
}
