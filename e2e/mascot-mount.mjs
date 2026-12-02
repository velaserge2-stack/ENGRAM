// Montaje para e2e/mascot.mjs (lo sirve Vite; mismas instancias de Preact que la mascota).
import { render, h } from 'preact';
import { Mascot } from '../src/chat/mascot.tsx';

const MODES = ['tutor', 'examinador', 'investigador', 'creador', 'analista'];
const STATES = ['idle', 'listening', 'thinking', 'responding', 'joy', 'error', 'sleep'];

const card = (label, props, style = {}) =>
  h(
    'div',
    {
      class: 'glass',
      style: {
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '6px',
        padding: '10px 12px',
        borderRadius: '14px',
        background: '#f5f6f8',
        border: '1px solid rgba(0,0,0,.08)',
        ...style,
      },
    },
    h(Mascot, props),
    h('span', { style: { font: '600 11px/1.2 system-ui,sans-serif', color: '#333' } }, label),
  );

const row = (name, title, items) =>
  h(
    'section',
    { 'data-row': name, style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
    h('div', { style: { font: '700 12px/1.2 system-ui,sans-serif', color: '#555', textTransform: 'uppercase', letterSpacing: '.04em' } }, title),
    h('div', { style: { display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end' } }, ...items),
  );

export const mount = (el, state, size) => render(h(Mascot, { state, size }), el);

export function mountShowcase(el) {
  render(
    h(
      'div',
      { id: 'mascot-showcase', style: { display: 'flex', flexDirection: 'column', gap: '18px', padding: '20px', background: '#fff', minHeight: '100vh', boxSizing: 'border-box' } },
      row('modes', 'Fila 1 · Modos (72 px) + variantes + simplificada (24 / 32 px)', [
        ...MODES.map((mode) => card(mode, { mode, size: 72, animate: false })),
        card('socratic', { mode: 'tutor', socratic: true, size: 72, animate: false }),
        card('clinica', { mode: 'tutor', level: 'clinica', size: 72, animate: false }),
        card('24 px', { mode: 'tutor', size: 24, animate: false }),
        card('32 px', { mode: 'analista', size: 32, animate: false }),
      ]),
      row('states', 'Fila 2 · 7 estados (64 px)', STATES.map((state) => card(state, { state, size: 64 }))),
      row('accent', 'Monocromo vs Acento (--accent: #34c759)', [
        card('mono · tutor', { mode: 'tutor', size: 64, accent: false }),
        card('mono · examinador', { mode: 'examinador', size: 64, accent: false }),
        card('acento · tutor', { mode: 'tutor', size: 64, accent: true }, { '--accent': '#34c759' }),
        card('acento · examinador', { mode: 'examinador', size: 64, accent: true }, { '--accent': '#34c759' }),
      ]),
    ),
    el,
  );
}
