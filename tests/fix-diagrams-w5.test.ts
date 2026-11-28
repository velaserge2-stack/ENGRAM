// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyEdit } from '../src/diagrams/edit';
import { commitInline, looseLine, previewText } from '../src/diagrams/inline';
import { parseDiagram } from '../src/diagrams/parse';
import { serializeDiagram } from '../src/diagrams/serialize';
import { buildScene, diagramToSvg, exportLayout } from '../src/diagrams/export';
import { measureDoc, plainText, setMeasurer } from '../src/diagrams/measure';
import { edgeGeometry } from '../src/diagrams/edges';
import { orderEdits } from '../src/diagrams/editor';
import { layoutLayered } from '../src/diagrams/layout';
import { mountDiagrams } from '../src/diagrams/mount';
import { newDiagramText } from '../src/notes/diagramtype';
import type { DiagramDoc, DiagramKind, Edit } from '../src/diagrams/types';

beforeEach(() => setMeasurer((t, f) => t.length * parseFloat(/(\d+)px/.exec(f)![1]!) * 0.55));
afterEach(() => setMeasurer(null));
const P = (s: string, k: DiagramKind = 'flujo') => parseDiagram(s, k).doc;
const app = (d: DiagramDoc, e: Edit) => applyEdit(d, e);

describe('#35/#36 texto nuevo que el formato no puede escribir', () => {
  it('nodo libre «[[Nota]]» se lee de vuelta', () => {
    const d = P('[A] --> [B]');
    const r = app(d, looseLine(d, 'rect', '[[Nota]]'));
    expect(r.inverse.length).toBe(1);
    expect(r.doc.nodes.some((n) => n.text === '[[Nota]]')).toBe(true);
    expect(parseDiagram(serializeDiagram(r.doc), 'flujo').errors).toEqual([]);
  });
  it('texto que no ida y vuelta (o demasiado largo) = sin efecto, no línea con error', () => {
    const d = P('[A] --> [B]');
    expect(app(d, looseLine(d, 'rect', '[[a]')).inverse).toEqual([]);
    expect(app(d, looseLine(d, 'rect', 'x'.repeat(5001))).inverse).toEqual([]);
  });
  it('renombrar a «[[a]» no pierde la línea', () => {
    const d = P('[A] --> [B]');
    expect(app(d, { op: 'rename', id: 'n0', text: '[[a]' }).inverse).toEqual([]);
  });
  it('renombrar un rect a «/ruta/» conserva forma y texto', () => {
    const d = P('[A] --> [B]');
    const r = app(d, { op: 'rename', id: 'n0', text: '/ruta/' });
    expect(r.doc.nodes[0]).toMatchObject({ shape: 'rect', text: '/ruta/' });
    expect(parseDiagram(serializeDiagram(r.doc), 'flujo').doc.nodes[0]).toMatchObject({ shape: 'rect', text: '/ruta/' });
  });
});

describe('#37/#38/#39/#173 exportar = pantalla', () => {
  const sc = (src: string, k: DiagramKind = 'flujo') => { const d = P(src, k); const { layout, measured } = exportLayout(d); return { d, layout, scene: buildScene(d, layout, measured) }; };
  it('un nodo de una línea mide 44 px de alto, como la pantalla', () => {
    expect(sc('[A] --> [B]').scene.nodes.every((n) => n.h >= 44)).toBe(true);
  });
  it('conectores del mapa = layout.paths (nunca salen por abajo del padre)', () => {
    const { d, layout, scene } = sc('R\n' + Array.from({ length: 12 }, (_, i) => `- N${i}`).join('\n'), 'mapa');
    const ds = d.nodes.filter((n) => n.parent).map((n) => layout.paths.get(n.id));
    expect(scene.edges.map((e) => e.d)).toEqual(ds);
    expect(scene.edges.every((e) => e.width === 2)).toBe(true); // profundidad 1
  });
  it('mapa profundidad ≥ 2 = 1 px; flecha por defecto 2 px y guiones w*3 w*2', () => {
    expect(sc('R\n- A\n  - B', 'mapa').scene.edges.map((e) => e.width)).toEqual([2, 1]);
    const e = sc('[A] -- x --> [B] {dash}').scene.edges[0]!;
    expect(e.width).toBe(2);
    expect(e.dash).toEqual([6, 4]);
  });
  it('«2 * 3» y «5*3=15» salen literales, como en pantalla', () => {
    expect(plainText('2 * 3')).toBe('2 * 3');
    expect(plainText('5*3=15')).toBe('5*3=15');
    const svg = diagramToSvg(P('[2 * 3] -- 5*3=15 --> [B]'));
    expect(svg).toContain('2 * 3');
    expect(svg).toContain('5*3=15');
  });
  it('plainText quita pares **x**, *x* y [[x]]', () => {
    expect(plainText('**a** *b* [[c]]')).toBe('a b c');
  });
  it('los límites incluyen etiquetas largas y la sección sobrepasada de las curvas', () => {
    const d = P('[A] -- una etiqueta bastante larga de verdad --> [B]');
    const { layout, measured } = exportLayout(d);
    const s = buildScene(d, layout, measured);
    const e = s.edges[0]!;
    expect(e.labelAt!.x - 40).toBeGreaterThanOrEqual(s.bounds.x);
    expect(s.bounds.x + s.bounds.w).toBeGreaterThanOrEqual(e.labelAt!.x + 40);
  });
  it('SVG válido: sustitutos sueltos y U+FFFE se sanean', () => {
    const svg = diagramToSvg(P('[a\ud800b\ufffe] --> [B]'));
    expect(svg).not.toMatch(/[\ud800-\udfff\ufffe\uffff]/);
  });
});

describe('#40 Ordenar usa las medidas reales', () => {
  it('nodos largos no quedan solapados', () => {
    const d = P(`[${'palabra '.repeat(12)}] --> [${'otra '.repeat(14)}]\n[${'x'.repeat(60)}] --> [${'y'.repeat(60)}]`);
    const ed = orderEdits(d);
    let cur = d;
    for (const e of ed) cur = applyEdit(cur, e).doc;
    const ms = measureDoc(cur);
    const L = layoutLayered(cur, 'TB', new Map([...ms].map(([k, m]) => [k, { w: m.w, h: m.h }])));
    const bx = [...L.pos.values()];
    for (let i = 0; i < bx.length; i++) for (let j = i + 1; j < bx.length; j++) {
      const a = bx[i]!, b = bx[j]!;
      const ov = Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2;
      expect(ov).toBe(false);
    }
  });
});

describe('#41 título de un diagrama nuevo', () => {
  it('mapa: # y - iniciales, llaves', () => {
    for (const t of ['# Plan', '- Plan', '--- x', 'Plan {x=1}']) {
      const r = parseDiagram(newDiagramText('mapa', t), 'mapa');
      expect(r.errors).toEqual([]);
      expect(r.doc.nodes).toHaveLength(3);
    }
  });
  it('diagrama: barra invertida final y barra inicial', () => {
    for (const t of ['C:\\', 'a\\\\', '/x/']) {
      const r = parseDiagram(newDiagramText('diagrama', t), 'diagrama');
      expect(r.errors).toEqual([]);
      expect(r.doc.nodes).toHaveLength(2);
    }
  });
});

describe('#89/#94 nodo nuevo con el texto de uno existente', () => {
  it('flujo: la vista previa no salta al nodo existente (se queda el fantasma)', () => {
    const src = '[A] --> [B]\n';
    const p = previewText(src, 'flujo', { mode: 'new', shape: 'rect', text: 'A' });
    expect(p.id).not.toBe('n0');
    expect(p.id).not.toBeNull();
  });
  it('mapa: hermano igual al siguiente elige el nodo insertado, no el viejo', () => {
    const src = 'R\n- A\n- B\n';
    const c = commitInline(src, 'mapa', { mode: 'new', after: 'n1', shape: 'rect', text: 'B' });
    const after = parseDiagram(c.text, 'mapa').doc;
    expect(after.nodes.find((n) => n.id === c.id)?.line).toBe(2);
  });
});

describe('#90 flecha de un nodo a sí mismo', () => {
  it('bucle por el lado derecho, no línea degenerada', () => {
    const b = { x: 0, y: 0, w: 100, h: 44 };
    for (const route of ['recta', 'curva', 'orto'] as const) {
      const g = edgeGeometry(b, b, route, { width: 2, ends: 'flecha' });
      const xs = (g.d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number).filter((_, i) => i % 2 === 0);
      expect(Math.max(...xs)).toBeGreaterThan(50);
      expect(g.d).toContain('C');
      expect(g.head).toBeDefined();
    }
  });
});

describe('#93 desmontar restaura el respaldo', () => {
  it('vuelve el <pre><code>', () => {
    const root = document.createElement('div');
    root.innerHTML = '<div class="diag-host" data-kind="mapa" data-src="A&#10;- B"><pre><code>A</code></pre></div>';
    const off = mountDiagrams(root);
    expect(root.querySelector('pre')).toBeNull();
    off();
    expect(root.querySelector('pre code')?.textContent).toBe('A');
  });
});

describe('#171 entrada inválida avisa', () => {
  it('etiqueta con --> y texto de mapa con sufijo conocido marcan invalid', () => {
    const f = commitInline('[A] --> [B]\n', 'flujo', { mode: 'label', id: 'e0', text: 'a --> b', orig: '' });
    expect(f.invalid).toBe(true);
    expect(f.edits).toEqual([]);
    const m = commitInline('R\n- A\n', 'mapa', { mode: 'edit', id: 'n1', text: 'A {x=1}', orig: 'A' });
    expect(m.invalid).toBe(true);
  });
  it('sin cambios no es inválido', () => {
    expect(commitInline('R\n- A\n', 'mapa', { mode: 'edit', id: 'n1', text: 'A', orig: 'A' }).invalid).toBeUndefined();
  });
});

describe('mountDiagrams con host gestionado por Preact (DiagramSlot)', () => {
  it('cambiar src no acumula bloques <pre> de respaldo', async () => {
    const { h, render } = await import('preact');
    const { useEffect, useRef, useState } = await import('preact/hooks');
    function Slot(p: { src: string }) {
      const ref = useRef<HTMLDivElement>(null);
      const [ready, setReady] = useState(false);
      useEffect(() => {
        const el = ref.current!;
        el.dataset.kind = 'mapa'; el.dataset.src = p.src;
        const off = mountDiagrams(el); setReady(true);
        return () => { off(); setReady(false); };
      }, [p.src]);
      return h('div', { ref, class: 'diag-host' }, !ready && h('pre', null, h('code', null, p.src)));
    }
    const root = document.createElement('div');
    const tick = () => new Promise((r) => setTimeout(r, 10));
    render(h(Slot, { src: 'A\n- b' }), root); await tick();
    for (const s of ['C\n- d', 'E\n- f', 'G\n- h']) { render(h(Slot, { src: s }), root); await tick(); }
    expect(root.querySelectorAll('pre').length).toBe(0);
    expect(root.querySelectorAll('svg').length).toBe(1);
    render(null, root); await tick();
  });
  it('root === host: off() deja el host vacío (no restaura el <pre>) y quita la marca', () => {
    const el = document.createElement('div');
    el.className = 'diag-host'; el.dataset.kind = 'mapa'; el.dataset.src = 'A\n- b';
    el.innerHTML = '<pre><code>A</code></pre>';
    const off = mountDiagrams(el);
    expect(el.querySelectorAll('svg').length).toBe(1);
    off();
    expect(el.childNodes.length).toBe(0);
    expect(el.dataset.mounted).toBeUndefined();
  });
  it('root distinto del host: off() restaura el respaldo', () => {
    const root = document.createElement('div');
    root.innerHTML = '<div class="diag-host" data-kind="mapa" data-src="A\n- b"><pre><code>A</code></pre></div>';
    const off = mountDiagrams(root);
    expect(root.querySelectorAll('pre').length).toBe(0);
    off();
    expect(root.querySelectorAll('pre').length).toBe(1);
  });
});
