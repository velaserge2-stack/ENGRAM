// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { render, h } from 'preact';
import { Mascot, MASCOT_NAME, type MascotState } from '../src/chat/mascot';
import type { RoleId } from '../src/chat/roles';

const STATES: readonly MascotState[] = ['idle', 'listening', 'thinking', 'responding', 'error', 'joy', 'sleep'];
const MODES: readonly RoleId[] = ['tutor', 'examinador', 'investigador', 'creador', 'analista'];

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
    if (m === 'examinador') expect(svg.querySelector('.acc polygon.accf')).not.toBeNull();
    if (m === 'investigador') expect(svg.querySelector('.acc .lupa')).not.toBeNull();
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
