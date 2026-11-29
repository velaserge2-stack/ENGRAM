// Diagramas Mermaid en notas (bloque ```mermaid): dibujo, errores, seguridad, CSP y sin red.
// (incluye el caso sin red y los tamaños a 1180 y 390 px)
//   npm run build && npm run e2e:mermaid
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const SHOTS = process.env.SHOTS || new URL('./out/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const PORT = Number(process.env.PORT) || 4190;
const URL_ = `http://localhost:${PORT}/`;
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
const stop = () => server.kill();
process.on('exit', stop);
await new Promise((res, rej) => { server.stdout.on('data', (d) => String(d).includes('localhost') && res()); server.on('exit', (c) => rej(new Error('preview ' + c))); });
let type = pw[process.env.BROWSER || 'webkit'];
let browser;
try { browser = await type.launch(); } catch { type = pw.chromium; browser = await type.launch(); }
console.log('Navegador:', type.name());
const check = (c, m) => { if (!c) throw new Error('FALLÓ: ' + m); console.log('  ✓', m); };

const FENCES = {
  flowchart: 'flowchart TD\n  A[Inicio] --> B{¿Listo?}\n  B -->|Sí| C[Fin]\n  B -->|No| A',
  sequence: 'sequenceDiagram\n  Ana->>Beto: Hola\n  Beto-->>Ana: Qué tal',
  class: 'classDiagram\n  class Animal {\n    +String nombre\n    +comer()\n  }\n  Animal <|-- Perro',
  state: 'stateDiagram-v2\n  [*] --> Activo\n  Activo --> [*]',
  er: 'erDiagram\n  CLIENTE ||--o{ PEDIDO : hace',
  gantt: 'gantt\n  title Plan\n  dateFormat YYYY-MM-DD\n  section A\n  Tarea :a1, 2026-01-01, 5d',
  pie: 'pie title Mascotas\n  "Perros" : 40\n  "Gatos" : 60',
  mindmap: 'mindmap\n  root((Tema))\n    Idea A\n    Idea B',
  click: 'flowchart LR\n  A[Click] --> B\n  click A call alert(1)',
  xss: 'flowchart LR\n  A["<img src=x onerror=alert(1)>"] --> B',
  malo: 'flowchart TD\n  A --> --> ???',
};
if (process.env.SKIP) delete FENCES[process.env.SKIP];
const OK = Object.keys(FENCES).filter((k) => k !== 'malo');
const md = Object.values(FENCES).map((s) => '```mermaid\n' + s + '\n```').join('\n\n');

const requests = [], dialogs = [], errors = [];
const ctx = await browser.newContext({ viewport: { width: 1180, height: 1500 }, deviceScaleFactor: 2, locale: 'es-MX' });
await ctx.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)); });
const page = await ctx.newPage();
page.on('request', (r) => requests.push(r.url()));
page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
try {
  await page.goto(URL_ + '?app');
  await page.getByRole('button', { name: 'Con bóveda de ejemplo' }).click();
  await page.getByRole('heading', { name: 'Hoy', level: 1 }).waitFor();
  await page.goto(URL_ + '?app#/notas');
  await page.getByRole('button', { name: 'Nueva nota', exact: true }).first().click();
  await page.locator('.sheet').getByLabel('Título').fill('Prueba Mermaid');
  await page.locator('.sheet').getByLabel('Título').press('Enter');
  await page.locator('.doc').waitFor();
  await page.getByRole('button', { name: /Escribe o usa/ }).click();
  await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
  await page.keyboard.insertText(md);
  await page.locator('.doc h1, .doc .title, header').first().click({ position: { x: 2, y: 2 } }).catch(() => {});
  await page.keyboard.press('Escape');

  const imgs = page.locator('.doc .mm-host img.mm-img');
  await page.waitForFunction((n) => document.querySelectorAll('.doc .mm-host img.mm-img').length >= n, OK.length, { timeout: 60000 });
  check((await imgs.count()) === OK.length, `${OK.length} diagramas válidos dibujados (${await imgs.count()})`);
  check(await imgs.evaluateAll((l) => l.every((i) => i.src.startsWith('data:image/svg+xml,') && i.alt)), 'cada uno es <img> con data URL SVG y alt');
  check(await imgs.evaluateAll(async (l) => (await Promise.all(l.map((i) => i.decode().then(() => i.naturalWidth > 20, () => false)))).every(Boolean)), 'todos decodifican como imagen (no vacíos)');
  const svgs = await imgs.evaluateAll((l) => l.map((i) => decodeURIComponent(i.src.slice('data:image/svg+xml,'.length))));
  const fo = svgs.map((s, i) => [OK[i], /foreignObject/.test(s)]).filter((x) => x[1]).map((x) => x[0]);
  console.log('  · con foreignObject:', fo.join(', ') || 'ninguno');
  check(svgs.every((s) => !/<script|onerror=|javascript:/i.test(s)), 'ningún SVG lleva script, onerror ni javascript:');

  const bad = page.locator('.doc .mm-host', { has: page.locator('.mm-warn') });
  await bad.first().waitFor({ timeout: 20000 });
  check((await bad.count()) === 1, 'solo el inválido muestra aviso');
  check((await bad.locator('pre code').innerText()).includes('???'), 'el inválido conserva el código visible');
  check((await bad.locator('.mm-warn').getAttribute('role')) === 'status', 'aviso con role=status');
  check(await bad.locator('.mm-warn').evaluate((e) => e.hasAttribute('data-user-content')), 'aviso con data-user-content');

  check(!(await page.locator('.doc [onerror], .doc [onclick]').count()), 'sin onerror/onclick en el DOM de la nota');
  await page.waitForTimeout(500);
  check(dialogs.length === 0, 'ningún alert se ejecutó');
  const csp = await page.evaluate(() => window.__csp);
  // el único aviso esperado es el del propio ataque (`onerror=` del diagrama «xss»): la CSP (sin `unsafe-inline`) lo bloquea
  check(csp.every((v) => v === 'script-src-attr inline') && csp.length <= 1, 'CSP: solo el onerror del ataque fue bloqueado, ninguna otra violación ' + JSON.stringify(csp));
  const out = requests.filter((u) => !u.startsWith(URL_) && !u.startsWith('data:') && !u.startsWith('blob:'));
  check(out.length === 0, 'ninguna petición sale del origen local ' + JSON.stringify(out));
  const real = errors.filter((e) => !/Parse error|Syntax error|Lexical error|Expecting|Executing inline event handler/i.test(e));
  check(real.length === 0, 'sin errores no esperados en consola ' + JSON.stringify(real));

  // el estado de 2 nodos no se estira al ancho de la tarjeta (antes `width="100%"` lo agigantaba)
  const w = await page.locator('.mm-host').nth(OK.indexOf('state')).evaluate((h) => ({ img: h.querySelector('img').getBoundingClientRect().width, host: h.getBoundingClientRect().width }));
  check(w.img < w.host - 40, `el diagrama de estados no ocupa todo el ancho (${Math.round(w.img)} < ${Math.round(w.host)})`);
  await page.locator('.mm-host').nth(0).scrollIntoViewIfNeeded();
  await page.locator('.doc').screenshot({ path: SHOTS + '/mermaid-nota-1180.png' });

  // al recargar vuelve a pintarse
  await page.reload();
  await page.waitForFunction((n) => document.querySelectorAll('.doc .mm-host img.mm-img').length >= n, OK.length, { timeout: 60000 });
  check(true, 'al recargar la nota los diagramas se vuelven a pintar');
  check(dialogs.length === 0 && (await page.evaluate(() => window.__csp.every((v) => v === 'script-src-attr inline'))), 'tras recargar: sin alert ni otras violaciones CSP');
  // teléfono: 390 px, nada se agiganta y los anchos se desplazan dentro de su tarjeta
  await page.setViewportSize({ width: 390, height: 1500 });
  await page.waitForTimeout(500);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'a 390 px la página no desborda en horizontal');
  await page.locator('.doc').screenshot({ path: SHOTS + '/mermaid-nota-390.png' });
  await page.setViewportSize({ width: 1180, height: 1500 });

  // sin red: un diagrama de tipo aún no cargado muestra el código y el aviso de conexión
  await ctx.setOffline(true);
  await page.locator('.doc .mm-host').first().scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: /Escribe o usa/ }).click();
  await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
  await page.keyboard.insertText('```mermaid\njourney\n  title Día\n  section A\n    Café: 5: Yo\n```');
  await page.locator('.doc header, .doc h1').first().click({ position: { x: 2, y: 2 } }).catch(() => {});
  await page.keyboard.press('Escape');
  const off = page.locator('.doc .mm-host', { hasText: 'journey' });
  await off.locator('.mm-warn').waitFor({ timeout: 20000 });
  check(/diag\.mm_viejo|conexi/.test(await off.locator('.mm-warn').innerText()), 'sin red: aviso de conexión (no el error de sintaxis)');
  check((await off.locator('pre code').innerText()).includes('Café'), 'sin red: el código sigue visible');
  await ctx.setOffline(false);
  console.log('\nOK');
} catch (e) {
  console.error(String(e));
  await page.screenshot({ path: SHOTS + '/mermaid-fallo.png' }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  stop();
}
