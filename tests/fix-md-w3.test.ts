// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderCloze } from '../src/md/render';

describe('W3 md', () => {
  it('#76 cloze multilínea y marcadores dentro de atributos', () => {
    const h = renderCloze('{{c1::uno\ndos}} fin', 1, false);
    expect(h).toContain('cloze hidden');
    expect(h).not.toContain('uno');
    const h2 = renderCloze('![{{c1::secreto}}](x.png) y {{c1::otro}}', 1, true);
    expect(h2).not.toMatch(/alt="[^"]*<span/);
    expect(h2).toContain('<span class="cloze">otro</span>');
  });
  it('un cloze sin cerrar no se come el siguiente', () => {
    const h = renderCloze('{{c1::foo\n{{c2::bar}}', 2, false);
    expect(h).toContain('cloze hidden');
    expect(h).not.toContain('bar');
  });
});
