/**
 * Guardia central Nexus (F3): detecta contenido protegido (por `origen: 'nexus'` o sello invisible)
 * y bloquea exportación, compartición, duplicación, movimiento a propio, impresión y copiado.
 */
import { parseFrontmatter } from './frontmatter';
import { readNexus } from './nexus';
import { tieneSello } from './seal';
import type { VaultAdapter } from '../vault/types';
import { readTextOr, walk } from '../vault/util';

export const NEXUS_BLOCKED_MSG = 'Este contenido es de Nexus y no se puede exportar, duplicar ni copiar.';

export class NexusBlockedError extends Error {
  readonly code = 'nexus_blocked';
  constructor(message = NEXUS_BLOCKED_MSG) {
    super(message);
    this.name = 'NexusBlockedError';
  }
}

const TEXT_EXT_RE = /\.(md|markdown|txt|csv|ics|json)$/i;

/** Devuelve true si `itemOrText` corresponde a contenido Nexus (por `origen` o sello invisible). */
export function isNexusContent(itemOrText: unknown): boolean {
  if (!itemOrText) return false;
  if (typeof itemOrText === 'string') {
    if (tieneSello(itemOrText)) return true;
    const trimmed = itemOrText.replace(/^\uFEFF/, '');
    if (/^---\r?\n/.test(trimmed)) {
      if (parseFrontmatter(trimmed).data.origen === 'nexus') return true;
    }
    if (trimmed.startsWith('{') && /"origen"\s*:\s*"nexus"/.test(trimmed)) return true;
    if (/\bX-NEXUS-ORIGEN:\s*nexus\b/i.test(itemOrText)) return true;
    return false;
  }
  if (typeof itemOrText === 'object') {
    const obj = itemOrText as Record<string, unknown>;
    if (obj.origen === 'nexus' || obj.origin === 'nexus') return true;
    if (obj.data && typeof obj.data === 'object' && (obj.data as Record<string, unknown>).origen === 'nexus') return true;
    for (const k of ['raw', 'text', 'front', 'back', 'contenido', 'body', 'case', 'explanation']) {
      const v = obj[k];
      if (typeof v === 'string' && isNexusContent(v)) return true;
    }
    if (Array.isArray(obj.notes)) {
      for (const n of obj.notes) if (isNexusContent(n)) return true;
    }
    if (Array.isArray(obj.questions)) {
      for (const q of obj.questions) if (isNexusContent(q)) return true;
    }
  }
  return false;
}

/** Comprueba si una ruta de la bóveda pertenece a un paquete Nexus o contiene sello/origen Nexus. */
export async function isNexusPath(vault: VaultAdapter, path: string): Promise<boolean> {
  if (!path) return false;
  try {
    const reg = await readNexus(vault);
    for (const pkg of Object.values(reg)) {
      if (pkg.files.includes(path)) return true;
    }
  } catch {
    /* continuar con lectura del archivo */
  }
  if (TEXT_EXT_RE.test(path)) {
    const text = await readTextOr(vault, path, '').catch(() => '');
    if (text && isNexusContent(text)) return true;
  }
  return false;
}

/** Comprueba si la bóveda contiene al menos un archivo o paquete Nexus. */
export async function vaultHasNexus(vault: VaultAdapter): Promise<boolean> {
  try {
    const reg = await readNexus(vault);
    for (const pkg of Object.values(reg)) {
      if (pkg.files.length > 0) return true;
    }
  } catch {
    /* continuar */
  }
  for (const dir of ['decks', 'notes', 'exams-bank', 'exams', 'calendar', 'templates']) {
    const files = await walk(vault, dir).catch(() => []);
    for (const f of files) {
      if (!TEXT_EXT_RE.test(f.path)) continue;
      const text = await readTextOr(vault, f.path, '').catch(() => '');
      if (text && isNexusContent(text)) return true;
    }
  }
  return false;
}

/** Lanza `NexusBlockedError` si `itemOrText` es contenido Nexus. */
export function assertNotNexus(itemOrText: unknown): void {
  if (isNexusContent(itemOrText)) throw new NexusBlockedError();
}

/** Devuelve true si está bloqueado y notifica `onBlock(NEXUS_BLOCKED_MSG)`. */
export function guardNexus(itemOrText: unknown, onBlock?: (msg: string) => void): boolean {
  if (!isNexusContent(itemOrText)) return false;
  onBlock?.(NEXUS_BLOCKED_MSG);
  return true;
}

/** Instala interceptores globales de copy/cut (fase capture) y `navigator.clipboard.writeText`. */
export function installClipboardGuard(onBlock: (msg: string) => void): () => void {
  if (typeof document === 'undefined') return () => {};

  const getSelectedText = (): string => {
    const ae = document.activeElement;
    if (ae instanceof HTMLTextAreaElement || ae instanceof HTMLInputElement) {
      const s = ae.selectionStart ?? 0;
      const e = ae.selectionEnd ?? 0;
      if (e > s) return ae.value.slice(s, e);
    }
    return window.getSelection()?.toString() ?? '';
  };

  const isNexusSelection = (): boolean => {
    const ae = document.activeElement;
    if (ae instanceof Element && ae.closest('[data-origen="nexus"]')) return true;
    const sel = window.getSelection();
    const anchorEl = sel?.anchorNode instanceof Element ? sel.anchorNode : sel?.anchorNode?.parentElement;
    const focusEl = sel?.focusNode instanceof Element ? sel.focusNode : sel?.focusNode?.parentElement;
    if (anchorEl?.closest('[data-origen="nexus"]') || focusEl?.closest('[data-origen="nexus"]')) return true;
    const txt = getSelectedText();
    return Boolean(txt && tieneSello(txt));
  };

  const onCopyCut = (e: ClipboardEvent) => {
    if (!isNexusSelection()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    onBlock(NEXUS_BLOCKED_MSG);
  };

  document.addEventListener('copy', onCopyCut, true);
  document.addEventListener('cut', onCopyCut, true);

  let restoreClipboard: (() => void) | null = null;
  try {
    const cb = navigator.clipboard;
    if (cb && typeof cb.writeText === 'function') {
      const origWriteText = cb.writeText.bind(cb);
      const guardedWriteText = (text: string): Promise<void> => {
        if (isNexusContent(text) || document.activeElement?.closest('[data-origen="nexus"]')) {
          onBlock(NEXUS_BLOCKED_MSG);
          return Promise.reject(new NexusBlockedError());
        }
        return origWriteText(text);
      };
      try {
        cb.writeText = guardedWriteText;
        restoreClipboard = () => { cb.writeText = origWriteText; };
      } catch {
        try {
          Object.defineProperty(cb, 'writeText', { value: guardedWriteText, configurable: true, writable: true });
          restoreClipboard = () => {
            try { Object.defineProperty(cb, 'writeText', { value: origWriteText, configurable: true, writable: true }); } catch { /* noop */ }
          };
        } catch {
          /* clipboard de solo lectura */
        }
      }
    }
  } catch {
    /* entorno sin navigator.clipboard */
  }

  return () => {
    document.removeEventListener('copy', onCopyCut, true);
    document.removeEventListener('cut', onCopyCut, true);
    restoreClipboard?.();
  };
}
