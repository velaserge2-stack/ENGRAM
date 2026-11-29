// Único punto de carga bajo demanda de la vista de diagramas (CONTRATO §6): se importa con `import()` desde
// el render de nota solo si el HTML contiene `diag-host`. Nadie más importa este módulo ni `view.tsx`.
import { h, render } from 'preact';
import { DiagramView } from './view';
import { readBackdrop } from './parse';
import type { DiagramKind } from './types';
import { t } from '../i18n';

const KINDS: readonly string[] = ['mapa', 'flujo', 'diagrama', 'mermaid'];

/** Monta `DiagramView` en cada `.diag-host` (`data-kind`, `data-src`). Devuelve una función que los desmonta. */
export function mountDiagrams(root: HTMLElement): () => void {
  // el propio contenedor puede ser el host (DiagramSlot lo pasa así): antes solo se buscaban descendientes
  const hosts = root.matches('.diag-host') ? [root] : Array.from(root.querySelectorAll<HTMLElement>('.diag-host'));
  const done: { host: HTMLElement; kids: Node[]; off?: () => void }[] = [];
  for (const host of hosts) {
    if (host.dataset.mounted) continue;
    const kind = host.dataset.kind ?? '';
    if (!KINDS.includes(kind)) continue; // tipo desconocido: se queda el texto (`<pre><code>`)
    const text = host.dataset.src ?? host.textContent ?? '';
    host.dataset.mounted = '1';
    // el respaldo `<pre><code>` vuelve al desmontar (CONTRATO §5), salvo si el propio contenedor lo gestiona Preact (DiagramSlot): ahí
    // lo repinta él y restaurarlo dejaría dos bloques
    const kids = host === root ? [] : Array.from(host.childNodes);
    host.textContent = '';
    if (kind === 'mermaid') { done.push({ host, kids, off: mountMermaid(host, text) }); continue; }
    // `data-backdrop` = `fondo:` del frontmatter de la nota de diagrama (embed); si falta, `# fondo:` del texto
    render(h(DiagramView, { text, kind: kind as DiagramKind, backdrop: readBackdrop(text, host.dataset.backdrop) }), host);
    done.push({ host, kids });
  }
  return () => { for (const { host, kids, off } of done) { off?.(); render(null, host); if (host !== root) host.replaceChildren(...kids); delete host.dataset.mounted; } };
}

/**
 * ```mermaid: el código queda visible hasta que el dibujo está listo y si falla (navegador viejo, sintaxis, tamaño).
 * Siempre sobre papel claro (tarjeta blanca por CSS): se lee igual en modo oscuro y al imprimir.
 */
function mountMermaid(host: HTMLElement, src: string): () => void {
  let dead = false;
  const pre = document.createElement('pre'), code = document.createElement('code');
  code.textContent = src; pre.append(code); host.append(pre);
  const warn = (m: string) => { const p = document.createElement('p'); p.className = 'foot mm-warn'; p.setAttribute('role', 'status'); p.dataset.userContent = ''; p.textContent = m; host.append(p); };
  void import('./mermaid').then((m) => m.renderMermaid(src, false)).then((r) => {
    if (dead) return;
    if (!r.ok) return warn(r.error === 'big' ? t('diag.mm_grande') : r.error === 'load' ? t('diag.mm_viejo') : t('diag.mm_error', { msg: r.error === 'timeout' ? t('diag.mm_tiempo') : r.error }));
    const img = document.createElement('img');
    img.className = 'mm-img'; img.alt = t('diag.mm_alt'); img.src = r.url;
    host.replaceChildren(img);
  }).catch(() => { if (!dead) warn(t('diag.mm_viejo')); });
  return () => { dead = true; };
}
