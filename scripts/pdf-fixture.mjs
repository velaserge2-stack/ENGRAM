// PDF de 300 páginas con texto para `busqueda-pdf` (e2e/rendimiento.mjs): node scripts/pdf-fixture.mjs
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { mkdirSync, writeFileSync } from 'node:fs';
const OUT = new URL('../tests/fixtures/rendimiento/', import.meta.url).pathname;
const words = 'ritmo arteria ventrículo fármaco dosis sodio insulina tiroides bloqueo canal iones vacuna derivación pared'.split(' ');
const pdf = await PDFDocument.create();
const font = await pdf.embedStandardFont(StandardFonts.Helvetica);
for (let p = 0; p < 300; p++) {
  const page = pdf.addPage([595, 842]);
  for (let l = 0; l < 45; l++) {
    const line = Array.from({ length: 12 }, (_, k) => words[(p * 7 + l * 3 + k * 5) % words.length]).join(' ');
    page.drawText(line.normalize('NFD').replace(/[̀-ͯ]/g, ''), { x: 40, y: 800 - l * 17, size: 10, font });
  }
}
mkdirSync(OUT, { recursive: true });
writeFileSync(OUT + 'pdf300.pdf', await pdf.save());
