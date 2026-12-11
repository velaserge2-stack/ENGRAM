import { t } from '../i18n';
import { type ComponentChildren, createContext, type JSX } from 'preact';
import { useContext, useEffect, useId, useRef, useState } from 'preact/hooks';
import { Portal, useLayer } from './overlay';
import { isPhone, trackPhone } from '../theme';
import { ChevronDown, X } from 'lucide-preact';

export function Switch(props: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label class="switch">
      <input type="checkbox" role="switch" aria-label={props.label} checked={props.checked} disabled={props.disabled} onChange={(e) => props.onChange((e.target as HTMLInputElement).checked)} />
      <span />
    </label>
  );
}

export function Segmented<T extends string>(props: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div class="seg" role="group" aria-label={props.label}>
      {props.options.map(([v, t]) => (
        <button type="button" key={v} aria-pressed={props.value === v} onClick={() => props.onChange(v)}>
          {t}
        </button>
      ))}
    </div>
  );
}

/** Enter/Espacio activan un `role="button"`; solo si la tecla llega al propio elemento (no a un control hijo). */
export const activateKey = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  fn();
};

export function Row(props: { k: ComponentChildren; sub?: ComponentChildren; children?: ComponentChildren; onClick?: () => void }) {
  return (
    <div class={`row-i${props.onClick ? ' tap' : ''}`} onClick={props.onClick} role={props.onClick ? 'button' : undefined} tabIndex={props.onClick ? 0 : undefined} onKeyDown={props.onClick && activateKey(props.onClick)}>
      <div class="k">
        {props.k}
        {props.sub && <small>{props.sub}</small>}
      </div>
      {props.children}
    </div>
  );
}

/**
 * Secciones plegables (Prompt 6 · B4): dentro de este contexto, cada `Group` con título es un
 * acordeón (chevron, título y resumen de una línea). Fuera de él, `Group` no cambia.
 */
export const FoldCtx = createContext<{ isOpen: (key: string) => boolean; toggle: (key: string) => void; summary: Record<string, ComponentChildren> } | null>(null);

export function Group(props: { title?: string; footer?: ComponentChildren; children: ComponentChildren; id?: string; summary?: ComponentChildren }) {
  const fold = useContext(FoldCtx);
  if (fold && props.title) {
    const key = props.id ?? props.title;
    const open = fold.isOpen(key);
    const bodyId = `fold-${key.replace(/[^\p{L}\p{N}]+/gu, '-')}`;
    const sum = props.summary ?? fold.summary[key];
    return (
      <section class={`group glass fold${open ? ' open' : ''}`} style={{ marginTop: '18px' }} aria-label={props.title} id={props.id}>
        <h2 class="group-h fold-h">
          <button type="button" class="fold-btn" aria-expanded={open} aria-controls={bodyId} onClick={() => fold.toggle(key)}>
            <span class="fold-t">{props.title}{sum != null && sum !== '' && <small class="fold-s">{sum}</small>}</span>
            <ChevronDown size={20} class="chev" aria-hidden="true" />
          </button>
        </h2>
        <div class="fold-body" id={bodyId}>
          <div class="fold-in" inert={!open}>
            {props.children}
            {props.footer && <p class="group-f">{props.footer}</p>}
          </div>
        </div>
      </section>
    );
  }
  return (
    <section class="group glass" style={{ marginTop: '18px' }} aria-label={props.title} id={props.id}>
      {props.title && <h2 class="group-h">{props.title}</h2>}
      {props.children}
      {props.footer && <p class="group-f">{props.footer}</p>}
    </section>
  );
}

/** Hoja modal con "grabber": portal sobre <body>, velo oscuro, foco atrapado; Esc o tocar fuera la cierra. */
/** ¿Teléfono? (regla única de `theme.ts`); se actualiza al girar o cambiar de tamaño. */
export function usePhone(): boolean {
  const [phone, setPhone] = useState(isPhone());
  useEffect(() => trackPhone(setPhone), []);
  return phone;
}

/** Media query reactiva (girar/redimensionar). Sin `matchMedia`: false. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(query);
    const f = () => setOn(mq.matches);
    f();
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, [query]);
  return on;
}

export function Sheet(props: { title: string; onClose: () => void; children: ComponentChildren; actions?: ComponentChildren; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayer(props.onClose, { modal: true, el: () => ref.current });
  const downOnScrim = useRef(false); // cerrar solo si el toque también empezó en el velo (no al soltar una selección fuera)
  return (
    <Portal>
      <div class="scrim" onPointerDown={(e) => (downOnScrim.current = e.target === e.currentTarget)}
        onClick={(e) => { const ok = downOnScrim.current; downOnScrim.current = false; if (ok && e.target === e.currentTarget) props.onClose(); }}>
        <div class={`sheet glass strong${props.wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={props.title} tabIndex={-1} ref={ref}>
          <div class="grabber" aria-hidden="true" />
          <div class="sheet-h">
            <h2>{props.title}</h2>
            <div class="row">
              {props.actions}
              <button type="button" class="btn icon small" aria-label={t('design.cerrar')} onClick={props.onClose}>
                <X size={18} />
              </button>
            </div>
          </div>
          <div class="sheet-b">{props.children}</div>
        </div>
      </div>
    </Portal>
  );
}

export function PageTitle(props: { title: ComponentChildren; sub?: string; children?: ComponentChildren }) {
  return (
    <header class="page-title glass">
      <div>
        <h1>{props.title}</h1>
        {props.sub && <div class="sub">{props.sub}</div>}
      </div>
      {props.children && <div class="row wrap">{props.children}</div>}
    </header>
  );
}

export function Empty(props: { icon: JSX.Element; title: string; children: ComponentChildren; action?: ComponentChildren }) {
  return (
    <div class="empty glass">
      {props.icon}
      <h2>{props.title}</h2>
      <p>{props.children}</p>
      {props.action}
    </div>
  );
}

/** Valor con estado sin color: cero al 38 %, distinto de cero al 100 %. */
export function Num(props: { n: number | string; strong?: boolean }) {
  const zero = props.n === 0 || props.n === '0';
  return <span class={`num${zero ? ' t3' : ''}`} style={props.strong && !zero ? { fontWeight: 800 } : undefined}>{props.n}</span>;
}

export function KV(props: { k: string; v: number | string; strong?: boolean }) {
  const zero = props.v === 0 || props.v === '0' || props.v === '—';
  return (
    <div class="kv">
      <span class="k">{props.k}</span>
      <span class={`v${zero ? ' zero' : ''}`} style={props.strong && !zero ? { fontWeight: 800 } : undefined}>{props.v}</span>
    </div>
  );
}

export function Ring(props: { value: number; size?: number; label: string; text?: string; class?: string }) {
  const s = props.size ?? 96;
  const r = s / 2 - 7;
  const c = 2 * Math.PI * r;
  const raw = Number.isFinite(props.value) ? props.value : 0;
  const v = Math.max(0, Math.min(1, raw));
  const gid = `ring-${useId()}`;
  return (
    <svg class={`ring ${props.class ?? ''}`} width={s} height={s} viewBox={`0 0 ${s} ${s}`} role="img" aria-label={`${props.label}: ${props.text ?? Math.round(v * 100) + ' %'}`}>
      <defs>
        <linearGradient id={gid} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="var(--ring-c, var(--t1))" stop-opacity="0.68" />
          <stop offset="100%" stop-color="var(--ring-c, var(--t1))" stop-opacity="1" />
        </linearGradient>
      </defs>
      <circle class="track" cx={s / 2} cy={s / 2} r={r} fill="none" stroke="var(--fill)" stroke-width="8" />
      <circle class="val" cx={s / 2} cy={s / 2} r={r} fill="none" stroke={`url(#${gid})`} stroke-width="8" stroke-linecap="round" stroke-dasharray={c} stroke-dashoffset={c * (1 - v)} transform={`rotate(-90 ${s / 2} ${s / 2})`} style={v === 0 ? { opacity: 0 } : undefined} />
      <text class="num" x="50%" y="50%" text-anchor="middle" dominant-baseline="central" style={{ fill: 'var(--t1)', fontSize: `${s / 5}px`, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
        {props.text ?? `${Math.round(v * 100)}%`}
      </text>
    </svg>
  );
}

export function Bar(props: { value: number; label: string; outline?: boolean; class?: string }) {
  const raw = Number.isFinite(props.value) ? props.value : 0;
  const v = Math.max(0, Math.min(1, raw));
  return (
    <div class={`bar${props.outline ? ' outline' : ''}${props.class ? ` ${props.class}` : ''}`} role="meter" aria-label={props.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}>
      <i style={{ width: `${v * 100}%` }} />
    </div>
  );
}
