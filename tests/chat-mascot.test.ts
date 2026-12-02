// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, h, type ComponentChild } from 'preact';
import { act } from 'preact/test-utils';
import { Mascot, MASCOT_NAME, mascotState, pulseMascot, useMascotState, type MascotState } from '../src/chat/mascot';
import type { RoleId } from '../src/chat/roles';

const STATES: readonly MascotState[] = ['idle', 'listening', 'thinking', 'responding', 'error', 'joy', 'sleep'];
const MODES: readonly RoleId[] = ['tutor', 'examinador', 'investigador', 'creador', 'analista'];

let cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function mount(vnode: ComponentChild) {
  const box = document.createElement('div');
  document.body.appendChild(box);
  cleanups.push(() => { render(null, box); box.remove(); });
  act(() => { render(vnode, box); });
  return box;
}

describe('Mascot', () => {
  it.each(STATES)('renderiza %s: decorativa, sin imágenes ni enlaces', (s) => {
    const box = document.createElement('div');
    render(h(Mascot, { state: s, size: 72 }), box);
    const svg = box.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('data-state')).toBe(s);
    expect(svg.getAttribute('viewBox')).toBe('0 0 200 190');
    expect(svg.getAttribute('width')).toBe('72');
    expect(svg.getAttribute('height')).toBe(String(Math.round(72 * 0.95)));
    expect(svg.classList.contains('mascot')).toBe(true);
    expect(svg.classList.contains('grex')).toBe(true);
    expect(svg.querySelector('g.root > g.body')).not.toBeNull();
    expect(svg.querySelector('g.root > g.fx')).not.toBeNull();
    expect(svg.querySelector('defs')!.parentElement).toBe(svg);
    expect(svg.querySelector('ellipse.shadow')!.parentElement).toBe(svg);
    expect(svg.querySelector('.eyes .look .blinkg.blink .pupils')).not.toBeNull();
    expect(svg.querySelector('.fx .dots')).not.toBeNull();
    expect(svg.querySelector('.fx .sweat')).not.toBeNull();
    expect(svg.querySelector('.fx .zzz')).not.toBeNull();
    expect(svg.querySelectorAll('.fx .confetti circle')).toHaveLength(6);
    expect(box.querySelector('image, script, foreignObject, use, a')).toBeNull();
    expect(box.innerHTML).not.toMatch(/href|http|on\w+=|javascript:/i);
  });

  it('tamaño por defecto 44, modo tutor e idle', () => {
    const box = document.createElement('div');
    render(h(Mascot, { size: undefined }), box);
    const svg = box.querySelector('svg')!;
    expect(svg.getAttribute('width')).toBe('44');
    expect(svg.getAttribute('height')).toBe('42');
    expect(svg.getAttribute('data-state')).toBe('idle');
    expect(svg.getAttribute('data-mode')).toBe('tutor');
    expect(svg.querySelector('.acc')!.getAttribute('data-small')).toBeNull();
    expect(svg.querySelectorAll('.gloss ellipse')).toHaveLength(3);
  });

  it.each(MODES)('modo %s renderiza accesorio y boca propios', (m) => {
    const box = document.createElement('div');
    render(h(Mascot, { mode: m, size: 64 }), box);
    const svg = box.querySelector('svg')!;
    expect(svg.getAttribute('data-mode')).toBe(m);
    expect(svg.querySelector('.smile')!.getAttribute('d')).toBeTruthy();
    if (m === 'tutor') expect(svg.querySelectorAll('.acc circle.accs')).toHaveLength(2);
    if (m === 'examinador') {
      expect(svg.querySelector('.acc polygon.accf')).not.toBeNull();
      expect(svg.querySelector('.acc .tassel')).not.toBeNull();
    }
    if (m === 'investigador') expect(svg.querySelector('.acc .lupa.sweep')).not.toBeNull();
    if (m === 'creador') {
      expect(svg.querySelector('.smile')!.getAttribute('fill')).toBe('#1b1c1f');
      expect(svg.querySelectorAll('.acc .spark')).toHaveLength(2);
    }
    if (m === 'analista') expect(svg.querySelectorAll('.acc .bars rect.accf')).toHaveLength(3);
  });

  it('socratic agrega ceja .soc y globo ? .qm', () => {
    const box = document.createElement('div');
    render(h(Mascot, { socratic: true, size: 64 }), box);
    expect(box.querySelector('.soc')).not.toBeNull();
    expect(box.querySelector('.fx .qm text')?.textContent).toBe('?');
  });

  it('level="clinica" agrega estetoscopio .steth con .chest y .accf', () => {
    const box = document.createElement('div');
    render(h(Mascot, { level: 'clinica', size: 64 }), box);
    expect(box.querySelector('.steth .chest .accf')).not.toBeNull();
  });

  it('versión simplificada size <= 36: data-small="1", sin brillos ni .bars, conserva .blink', () => {
    const box = document.createElement('div');
    render(h(Mascot, { size: 32, mode: 'analista' }), box);
    const svg = box.querySelector('svg')!;
    expect(svg.querySelector('.acc')!.getAttribute('data-small')).toBe('1');
    expect(svg.querySelector('.gloss')).toBeNull();
    expect(svg.querySelector('.acc .bars')).toBeNull();
    expect(svg.querySelector('.blink')).not.toBeNull();
  });

  it('accent, animate=false y onTap funcionan', () => {
    const onTap = vi.fn();
    const box = document.createElement('div');
    render(h(Mascot, { accent: true, animate: false, onTap }), box);
    const svg = box.querySelector('svg')!;
    expect(svg.classList.contains('acento')).toBe(true);
    expect(svg.classList.contains('still')).toBe(true);
    svg.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it('nombre fijo GREX', () => expect(MASCOT_NAME).toBe('GREX'));

  it('cada instancia lleva sus propios 3 gradientes (b, s, h)', () => {
    const box = document.createElement('div');
    render(h('div', null, h(Mascot, { size: 48 }), h(Mascot, { size: 48 })), box);
    const rads = [...box.querySelectorAll('radialGradient')].map((g) => g.id);
    const lins = [...box.querySelectorAll('linearGradient')].map((g) => g.id);
    expect(rads).toHaveLength(4);
    expect(lins).toHaveLength(2);
    expect(new Set([...rads, ...lins]).size).toBe(6);
    const clouds = box.querySelectorAll('path.cloud');
    expect(clouds[1]!.getAttribute('fill')).toBe(`url(#${rads[2]})`);
    expect(clouds[1]!.getAttribute('stroke')).toBe(`url(#${lins[1]})`);
  });
});

describe('Mascot · Fase 3 (interactividad, pulsos, sleep y árbitro)', () => {
  it('mascotState soporta pulse (joy/error) y sleep con prioridad correcta', () => {
    const m = (role: 'user' | 'assistant' | 'error', text = '') => ({ id: 1, role, text });
    expect(mascotState(false, [], { busy: false }, { pulse: 'joy', sleep: true })).toBe('joy');
    expect(mascotState(true, [], { busy: false }, { pulse: 'joy' })).toBe('joy');
    expect(mascotState(false, [], { busy: false }, { pulse: 'error' })).toBe('error');
    expect(mascotState(false, [], { busy: false }, { sleep: true })).toBe('sleep');
    expect(mascotState(true, [], { busy: false }, { sleep: true })).toBe('listening');
    expect(mascotState(false, [m('user', 'hi'), m('assistant', '')], { busy: true }, { pulse: 'joy' })).toBe('thinking');
    expect(mascotState(false, [m('user', 'hi'), m('assistant', 'ok')], { busy: true }, { pulse: 'joy' })).toBe('responding');
    expect(mascotState(false, [m('error')], { busy: false }, { pulse: 'joy' })).toBe('error');
  });

  it('useMascotState pasa a sleep tras 60s, pausa con document.hidden y limpia timers al desmontar', () => {
    vi.useFakeTimers();
    let hidden = false;
    const origDesc = Object.getOwnPropertyDescriptor(document, 'hidden');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    cleanups.push(() => {
      if (origDesc) Object.defineProperty(document, 'hidden', origDesc);
      else delete (document as { hidden?: boolean }).hidden;
    });

    const Probe = ({ typing = false, pomoBreak = false }: { typing?: boolean; pomoBreak?: boolean }) => {
      const s = useMascotState(typing, { pomoBreak });
      return h('span', { 'data-s': s });
    };

    const box = mount(h(Probe, { typing: false, pomoBreak: false }));
    const read = () => box.querySelector('span')!.getAttribute('data-s');
    expect(read()).toBe('idle');

    // Ocultar pestaña limpia timer: avanzar 120s no duerme
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(read()).toBe('idle');
    hidden = true;
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(read()).toBe('idle');

    // Al volver visible reinicia los 60s
    hidden = false;
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    act(() => { vi.advanceTimersByTime(59_000); });
    expect(read()).toBe('idle');
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(read()).toBe('sleep');

    // Actividad despierta y pomoBreak duerme de inmediato (y bloquea wake por pointerdown/keydown)
    act(() => { window.dispatchEvent(new Event('pointerdown')); });
    expect(read()).toBe('idle');
    act(() => { render(h(Probe, { pomoBreak: true }), box); });
    expect(read()).toBe('sleep');
    act(() => {
      window.dispatchEvent(new Event('pointerdown'));
      window.dispatchEvent(new Event('keydown'));
    });
    expect(read()).toBe('sleep');

    // Limpieza al desmontar
    act(() => { render(null, box); });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('pulseMascot("joy") activa joy temporalmente y vuelve a idle', () => {
    vi.useFakeTimers();
    const Probe = () => h('span', { 'data-s': useMascotState(false) });
    const box = mount(h(Probe, {}));
    const read = () => box.querySelector('span')!.getAttribute('data-s');

    expect(read()).toBe('idle');
    act(() => { pulseMascot('joy', 1800); });
    expect(read()).toBe('joy');
    act(() => { vi.advanceTimersByTime(1799); });
    expect(read()).toBe('joy');
    act(() => { vi.advanceTimersByTime(1); });
    expect(read()).toBe('idle');
  });

  it('3 toques seguidos activan .dizzy temporalmente; cambio de mode activa .swap', () => {
    vi.useFakeTimers();
    const box = mount(h(Mascot, { mode: 'tutor', size: 64 }));
    const svg = () => box.querySelector('svg')!;

    expect(svg().classList.contains('dizzy')).toBe(false);
    expect(svg().classList.contains('swap')).toBe(false);

    // 3 toques dentro de 1200ms -> .tap y .dizzy
    act(() => { svg().dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(svg().classList.contains('tap')).toBe(true);
    expect(svg().classList.contains('dizzy')).toBe(false);
    act(() => {
      vi.advanceTimersByTime(300);
      svg().dispatchEvent(new MouseEvent('click', { bubbles: true }));
      vi.advanceTimersByTime(300);
      svg().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(svg().classList.contains('dizzy')).toBe(true);
    act(() => { vi.advanceTimersByTime(1800); });
    expect(svg().classList.contains('dizzy')).toBe(false);
    expect(svg().classList.contains('tap')).toBe(false);

    // Cambio de mode -> .swap temporal (~850ms)
    act(() => { render(h(Mascot, { mode: 'creador', size: 64 }), box); });
    expect(svg().classList.contains('swap')).toBe(true);
    act(() => { vi.advanceTimersByTime(850); });
    expect(svg().classList.contains('swap')).toBe(false);
  });

  it('árbitro: 2 Mascot con animate=true -> como mucho 1 sin .still; seguimiento rAF en ±5px/±4px', () => {
    const box = mount(h('div', null, h(Mascot, { size: 48, animate: true }), h(Mascot, { size: 64, animate: true })));
    const svgs = [...box.querySelectorAll('svg')];
    expect(svgs).toHaveLength(2);
    const live = svgs.filter((s) => !s.classList.contains('still'));
    expect(live.length).toBeLessThanOrEqual(1);
    expect(live).toHaveLength(1);
    expect(live[0]).toBe(svgs[1]); // size 64 > 48

    const rafQueue: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { rafQueue.push(cb); return rafQueue.length; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    cleanups.push(() => { vi.unstubAllGlobals(); });

    // Múltiples pointermove programan 1 solo rAF pendiente y acotan --lx/--ly a ±5px / ±4px
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 9999, clientY: -9999 }));
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 5000, clientY: -5000 }));
    expect(rafQueue).toHaveLength(1);
    rafQueue[0]!(16);
    expect(live[0]!.style.getPropertyValue('--lx')).toBe('5.00px');
    expect(live[0]!.style.getPropertyValue('--ly')).toBe('-4.00px');

    // Al reducir size del activo (64 -> 32), el otro (48) pasa a ser el único sin .still ni listener pointermove
    act(() => { render(h('div', null, h(Mascot, { size: 48, animate: true }), h(Mascot, { size: 32, animate: true })), box); });
    const svgs2 = [...box.querySelectorAll('svg')];
    const live2 = svgs2.filter((s) => !s.classList.contains('still'));
    expect(live2).toHaveLength(1);
    expect(live2[0]).toBe(svgs2[0]);
    expect(svgs2[1]!.style.getPropertyValue('--lx')).toBe('');
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 9999, clientY: -9999 }));
    expect(rafQueue).toHaveLength(2);
    rafQueue[1]!(32);
    expect(svgs2[0]!.style.getPropertyValue('--lx')).toBe('5.00px');
    expect(svgs2[1]!.style.getPropertyValue('--lx')).toBe('');
  });
});

