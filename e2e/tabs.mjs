// Pestañas de notas + renombrar (título y lápiz).
//   npm run build && npm run e2e:tabs      (ONLY=basico,reordenar,renombrar,limite,teclado,telefono)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const PORT = Number(process.env.PORT) || 4197;
const URL_ = `http://localhost:${PORT}/`;
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
await new Promise((res, rej) => { server.stdout.on('data', (d) => String(d).includes('localhost') && res()); server.on('exit', (c) => rej(new Error('preview ' + c))); });
let type = pw[process.env.BROWSER || 'webkit'];
let browser;
try { browser = await type.launch(); } catch { type = pw.chromium; browser = await type.launch(); }
console.log('Navegador:', type.name());
const check = (c, m) => { if (!c) throw new Error('FALLÓ: ' + m); console.log('  ✓', m); };
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const run = (k) => !only || only.includes(k);
const errors = [];

async function fresh(w = 1180, h = 820, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'es-MX', ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('dialog', (d) => d.accept());
  await page.goto(URL_ + '?app');
  await page.getByRole('button', { name: 'Con bóveda de ejemplo' }).click();
  await page.getByRole('heading', { name: 'Hoy', level: 1 }).waitFor();
  return { ctx, page };
}
async function newNote(page, title) {
  if (!page.url().includes('#/notas')) await page.goto(URL_ + '?app#/notas');
  if (await page.locator('.ntabs').count()) await page.getByRole('button', { name: 'Nota nueva', exact: true }).click();
  else await page.getByRole('button', { name: 'Nueva nota', exact: true }).first().click();
  await page.locator('.sheet').getByLabel('Título').fill(title);
  await page.locator('.sheet').getByLabel('Título').press('Enter');
  await page.locator('.doc').waitFor();
  await page.locator(`.ntab-t`, { hasText: title }).first().waitFor();
}
const list = (page) => page.getByRole('tablist', { name: 'Notas abiertas' });
const names = (page) => page.locator('.ntabs-list .ntab-t').allTextContents();
const tab = (page, name) => list(page).locator('.ntab', { hasText: name }).first();
const h1 = (page) => page.locator('.note-head h1').first().textContent();
const write = async (page, text) => {
  await page.getByRole('button', { name: /Escribe o usa/ }).click();
  await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
  await page.keyboard.type(text, { delay: 10 });
  await page.keyboard.press('Escape');
};

try {
  if (run('basico')) {
    console.log('Abrir, cambiar sin perder texto, cerrar y restaurar');
    const { ctx, page } = await fresh();
    for (const n of ['Alfa', 'Beta', 'Gamma']) await newNote(page, n);
    check((await names(page)).join() === 'Alfa,Beta,Gamma', 'tres notas = tres pestañas en orden');
    check((await list(page).getByRole('tab', { selected: true }).textContent()).includes('Gamma'), 'la última abierta es la activa (aria-selected)');
    // el encabezado y la barra: la barra va ARRIBA del encabezado
    const yb = (await page.locator('.ntabs').boundingBox()).y, yh = (await page.locator('.note-head').boundingBox()).y;
    check(yb < yh, 'la barra de pestañas está arriba del encabezado de la nota');
    await tab(page, 'Alfa').locator('.ntab-t').click();
    await page.locator('.note-head h1', { hasText: 'Alfa' }).waitFor();
    await page.getByRole('button', { name: /Escribe o usa/ }).click();
    await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
    await page.keyboard.type('texto sin guardar de alfa', { delay: 5 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ntab-dot:not([aria-hidden])', { timeout: 1500 });
    check(true, 'punto de cambios sin confirmar tras editar');
    await tab(page, 'Beta').locator('.ntab-t').click(); // de inmediato: no debe perder texto
    await page.locator('.note-head h1', { hasText: 'Beta' }).waitFor();
    await tab(page, 'Alfa').locator('.ntab-t').click();
    await page.locator('.doc', { hasText: 'texto sin guardar de alfa' }).waitFor({ timeout: 3000 });
    check(true, 'el texto escrito sobrevive al cambio inmediato de pestaña');
    await page.waitForFunction(() => !document.querySelector('.ntab-dot:not([aria-hidden])'), null, { timeout: 4000 });
    check(true, 'el punto desaparece cuando SafeVault confirma');
    // menú contextual
    await tab(page, 'Gamma').locator('.ntab-t').click({ button: 'right' });
    const menu = page.getByRole('menu');
    for (const n of ['Renombrar', 'Cerrar', 'Cerrar las demás', 'Cerrar a la derecha']) check(await menu.getByRole('menuitem', { name: n, exact: true }).isVisible(), `menú: ${n}`);
    check(await menu.getByRole('menuitem', { name: 'Cerrar a la derecha', exact: true }).isDisabled(), 'en la última, «Cerrar a la derecha» está desactivado');
    await page.keyboard.press('Escape');
    await tab(page, 'Alfa').locator('.ntab-t').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Cerrar a la derecha', exact: true }).click();
    check((await names(page)).join() === 'Alfa', 'cerrar a la derecha deja solo Alfa');
    await newNote(page, 'Delta');
    await newNote(page, 'Epsilon');
    // cerrar la activa → vecina
    await list(page).locator('.ntab', { hasText: 'Epsilon' }).getByRole('button', { name: /Cerrar Epsilon/ }).click();
    await page.locator('.note-head h1', { hasText: 'Delta' }).waitFor();
    check((await names(page)).join() === 'Alfa,Delta' && (await h1(page)) === 'Delta', 'cerrar la activa pasa a la vecina');
    // recargar: se restauran
    await page.reload();
    await list(page).waitFor();
    check((await names(page)).join() === 'Alfa,Delta', 'tras recargar se restauran las pestañas');
    check((await list(page).getByRole('tab', { selected: true }).textContent()).includes('Delta'), 'y la activa');
    // cerrar todas → estado vacío
    await tab(page, 'Delta').getByRole('button', { name: /Cerrar/ }).click();
    await tab(page, 'Alfa').getByRole('button', { name: /Cerrar/ }).click();
    await page.waitForFunction(() => !document.querySelector('.ntabs'));
    check(!(await page.locator('.note-ed').count()), 'cerrar la última lleva al estado vacío');
    await page.screenshot({ path: OUT + 'tabs-vacio.png' });
    await ctx.close();
  }

  if (run('reordenar')) {
    console.log('Reordenar arrastrando');
    const { ctx, page } = await fresh();
    for (const n of ['Uno', 'Dos', 'Tres']) await newNote(page, n);
    const a = await tab(page, 'Uno').boundingBox(), c = await tab(page, 'Tres').boundingBox();
    await page.mouse.move(a.x + 20, a.y + 20);
    await page.mouse.down();
    await page.waitForTimeout(550);
    for (let i = 1; i <= 12; i++) await page.mouse.move(a.x + 20 + ((c.x - a.x) * i) / 12, a.y + 20);
    await page.mouse.up();
    await page.waitForTimeout(200);
    check((await names(page)).join() === 'Dos,Tres,Uno', 'arrastrar Uno sobre Tres lo mueve al final: ' + (await names(page)).join());
    await page.reload();
    await list(page).waitFor();
    check((await names(page)).join() === 'Dos,Tres,Uno', 'el orden se restaura al recargar');
    await page.screenshot({ path: OUT + 'tabs-desktop.png' });
    await ctx.close();
  }

  if (run('renombrar')) {
    console.log('Renombrar desde la pestaña y desde el lápiz');
    const { ctx, page } = await fresh();
    await newNote(page, 'Origen');
    await newNote(page, 'Otra');
    await tab(page, 'Origen').locator('.ntab-t').click();
    await page.locator('.note-head h1', { hasText: 'Origen' }).waitFor();
    await page.getByRole('button', { name: /Escribe o usa/ }).click();
    await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA');
    await page.keyboard.type('contenido pendiente xyz', { delay: 5 });
    await page.keyboard.press('Escape');
    // desde la pestaña (doble clic), con texto aún sin guardar
    await tab(page, 'Origen').locator('.ntab-t').dblclick();
    const inp = list(page).getByLabel('Nombre de la nota');
    await inp.waitFor();
    check((await inp.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))) >= 16, 'el campo de la pestaña tiene ≥ 16 px');
    await inp.fill('Nuevo Titulo Uno');
    await inp.press('Enter');
    await page.locator('.note-head h1', { hasText: 'Nuevo Titulo Uno' }).waitFor();
    check((await names(page)).join() === 'Nuevo Titulo Uno,Otra', 'la pestaña toma el nuevo título en su mismo lugar');
    await page.locator('.doc', { hasText: 'contenido pendiente xyz' }).waitFor({ timeout: 3000 });
    check(true, 'el texto sin guardar sigue tras renombrar');
    await page.getByText(/Nota renombrada/).first().waitFor();
    check(true, 'toast de renombrado');
    check(page.url().includes(encodeURIComponent('Nuevo Titulo Uno')), 'la ruta apunta a la nueva nota');
    // el buscador encuentra el nuevo título
    await page.getByRole('searchbox').or(page.locator('.notes-search input')).first().fill('Nuevo Titulo Uno');
    await page.waitForFunction(() => document.body.innerText.includes('Nuevo Titulo Uno'), null, { timeout: 4000 });
    check(true, 'el buscador encuentra el título nuevo');
    await page.locator('.notes-search input').first().fill('');
    // deshacer
    await page.locator('.toast-act').click();
    await page.locator('.note-head h1', { hasText: 'Origen' }).waitFor();
    check((await names(page)).join() === 'Origen,Otra', 'Deshacer devuelve el título y la pestaña a su lugar');
    await page.locator('.doc', { hasText: 'contenido pendiente xyz' }).waitFor({ timeout: 3000 });
    // lápiz
    await tab(page, 'Otra').locator('.ntab-t').click();
    await page.locator('.note-head h1', { hasText: 'Otra' }).waitFor();
    const pen = page.getByRole('button', { name: 'Renombrar nota' });
    const pb = await pen.boundingBox();
    check(pb.width >= 44 && pb.height >= 44, `el lápiz tiene objetivo táctil ≥ 44 px (${Math.round(pb.width)}×${Math.round(pb.height)})`);
    await pen.click();
    const ti = page.locator('.note-title-input');
    await ti.waitFor();
    await ti.fill('Con Lapiz');
    await ti.press('Enter');
    await page.locator('.note-head h1', { hasText: 'Con Lapiz' }).waitFor();
    check((await names(page)).includes('Con Lapiz'), 'el lápiz renombra y la pestaña lo refleja');
    // duplicado
    await page.getByRole('button', { name: 'Renombrar nota' }).click();
    await page.locator('.note-title-input').fill('Origen');
    await page.locator('.note-title-input').press('Enter');
    await page.getByText(/Ya hay una nota con ese nombre/).first().waitFor();
    check((await h1(page)) === 'Con Lapiz', 'nombre duplicado: aviso y el título anterior se queda');
    // Esc cancela
    await page.getByRole('button', { name: 'Renombrar nota' }).click();
    await page.locator('.note-title-input').fill('Descartado');
    await page.locator('.note-title-input').press('Escape');
    check((await h1(page)) === 'Con Lapiz', 'Esc cancela');
    // inválido
    await page.getByRole('button', { name: 'Renombrar nota' }).click();
    await page.locator('.note-title-input').fill('a/b');
    await page.locator('.note-title-input').press('Enter');
    await page.getByText(/El nombre no puede llevar/).first().waitFor();
    check(true, 'nombre con caracteres inválidos: aviso');
    await ctx.close();
  }

  if (run('limite')) {
    console.log('Límite de 12 pestañas');
    const { ctx, page } = await fresh();
    for (let i = 1; i <= 12; i++) await newNote(page, `Nota ${String.fromCharCode(64 + i)}`);
    check((await names(page)).length === 12, '12 pestañas abiertas');
    await page.getByRole('button', { name: 'Nota nueva', exact: true }).click();
    await page.locator('.sheet').getByLabel('Título').fill('Nota Z');
    await page.locator('.sheet').getByLabel('Título').press('Enter');
    await page.getByText(/Máximo 12 pestañas/).first().waitFor();
    check((await names(page)).length === 12 && !(await names(page)).includes('Nota Z'), 'la 13.ª no se abre, aviso y no se cierra nada');
    await ctx.close();
  }

  if (run('teclado')) {
    console.log('Teclado');
    const { ctx, page } = await fresh();
    for (const n of ['Ka', 'Kb', 'Kc']) await newNote(page, n);
    await tab(page, 'Kc').focus();
    await page.keyboard.press('Home');
    check((await page.evaluate(() => document.activeElement?.textContent ?? '')).includes('Ka'), 'Inicio enfoca la primera');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.locator('.note-head h1', { hasText: 'Kb' }).waitFor();
    check(true, 'flechas y Intro cambian de pestaña');
    check(await page.evaluate(() => document.activeElement?.getAttribute('role') === 'tab'), 'el foco se queda en la barra');
    await page.keyboard.press('Control+Alt+PageDown');
    await page.locator('.note-head h1', { hasText: 'Kc' }).waitFor();
    check(true, 'atajo: pestaña siguiente');
    await page.keyboard.press('Control+Alt+PageUp');
    await page.locator('.note-head h1', { hasText: 'Kb' }).waitFor();
    check(true, 'atajo: pestaña anterior');
    await page.keyboard.press('Control+Alt+w');
    await page.waitForFunction(() => document.querySelectorAll('.ntab').length === 2);
    check((await names(page)).join() === 'Ka,Kc', 'atajo: cerrar la pestaña');
    await ctx.close();
  }

  if (run('telefono')) {
    console.log('Teléfono');
    const { ctx, page } = await fresh(390, 844, { hasTouch: true, isMobile: true });
    for (const n of ['Nota larga de teléfono uno', 'Nota larga de teléfono dos', 'Nota larga de teléfono tres', 'Nota cuatro']) await newNote(page, n);
    check(await page.evaluate(() => document.documentElement.classList.contains('is-phone')), 'modo teléfono');
    const r = await page.evaluate(() => {
      const l = document.querySelector('.ntabs-list');
      return { scroll: l.scrollWidth > l.clientWidth, page: document.documentElement.scrollWidth <= innerWidth, h: Math.round(document.querySelector('.ntab').getBoundingClientRect().height), plus: Math.round(document.querySelector('.ntab-plus').getBoundingClientRect().width) };
    });
    check(r.scroll, 'la tira se desplaza en horizontal');
    check(r.page, 'la página no tiene scroll horizontal');
    check(r.h >= 44 && r.plus >= 44, `objetivos ≥ 44 px (${r.h}, ${r.plus})`);
    check(await page.locator('.ntab[aria-selected="true"]').evaluate((e) => { const b = e.getBoundingClientRect(); return b.left >= -1 && b.right <= innerWidth + 1; }), 'la pestaña activa está a la vista');
    await page.screenshot({ path: OUT + 'tabs-telefono.png' });
    await ctx.close();
  }

  check(errors.length === 0, 'sin errores en consola' + (errors.length ? ': ' + errors.join(' | ') : ''));
  console.log('\nOK');
} catch (e) {
  console.error('Errores de consola:', errors);
  for (const c of browser.contexts()) for (const [i, pg] of c.pages().entries()) await pg.screenshot({ path: OUT + `tabs-fallo-${i}.png` }).catch(() => {});
  throw e;
} finally {
  await browser.close();
  server.kill();
}
