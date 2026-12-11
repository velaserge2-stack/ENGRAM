// Simulacros a medias: empezar otro no borra el anterior; todos salen como avisos (Continuar / Descartar).
//   npm run build && npm run e2e:espera      (BROWSER=webkit|chromium)
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { strToU8, zipSync } from 'fflate';

const require = createRequire(import.meta.url);
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const PORT = Number(process.env.PORT) || 4181;
const URL_ = `http://localhost:${PORT}/`;
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
await new Promise((res, rej) => { server.stdout.on('data', (d) => String(d).includes('localhost') && res()); server.on('exit', (c) => rej(new Error('preview ' + c))); });
let kind = process.env.BROWSER || 'webkit';
let browser;
try { browser = await pw[kind].launch(); } catch { kind = 'chromium'; browser = await pw.chromium.launch(); }
console.log('Navegador:', kind);
let failed = 0;
const check = (c, m) => { if (!c) failed++; console.log(c ? '  ✓' : '  ✗', m); };
const zip = zipSync({ 'exams-bank/cardio.md': strToU8(readFileSync(new URL('../examples/simulacros/cardio-parcial.md', import.meta.url), 'utf8')) }, { level: 0 });

try {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, locale: 'es-MX' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.goto(URL_ + '?app');
  await page.getByRole('button', { name: 'Con bóveda de ejemplo' }).click();
  await page.getByRole('heading', { name: 'Hoy', level: 1 }).waitFor();
  await page.goto(URL_ + '?app#/mazos');
  await page.getByRole('button', { name: 'Importar archivo' }).click();
  await page.locator('.sheet input[type=file]').first().setInputFiles({ name: 'banco.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
  await page.locator('.sheet').getByRole('button', { name: 'Importar', exact: true }).click();
  await page.waitForTimeout(1000);
  for (let i = 0; i < 3 && (await page.locator('.scrim').count()); i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(200); }

  const pills = () => page.locator('[role=group][aria-label="Simulacros a medias"] .banner');
  const home = async () => { await page.goto(URL_ + '?app#/simulacros'); await page.getByRole('button', { name: /Crear simulacro/ }).first().waitFor(); await page.waitForTimeout(400); };
  const start = async () => {
    await home();
    await page.getByRole('button', { name: /Crear simulacro/ }).first().click();
    await page.locator('.sheet').getByRole('button', { name: 'Todos', exact: true }).click(); // la hoja ya no preselecciona bancos
    await page.locator('.sheet').getByRole('button', { name: /^Empezar/ }).click();
    await page.waitForURL(/#\/simulacros\/hacer/);
    await page.waitForTimeout(500);
  };

  await home();
  check((await pills().count()) === 0, 'sin simulacros a medias no hay avisos');
  await start();
  await home();
  check((await pills().count()) === 1, 'un simulacro a medias: un aviso');

  await start();
  check((await page.locator('.toast').allTextContents()).some((t) => /en espera/.test(t)), 'empezar otro avisa que el anterior quedó en espera');
  await home();
  check((await pills().count()) === 2, 'tras empezar otro, salen los dos');
  await start();
  await home();
  check((await pills().count()) === 3, 'tras empezar un tercero, salen los tres');
  const continuar = await pills().locator('a, button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')).filter((x) => x && x.startsWith('Continuar')));
  check(continuar.length === 3, `cada aviso tiene su botón «Continuar» (${continuar.length})`);

  // continuar una en espera: pasa a ser la activa y la activa pasa a espera; siguen siendo 3
  const pausedBtn = pills().nth(1).locator('button.primary');
  await pausedBtn.click();
  await page.waitForURL(/#\/simulacros\/hacer/);
  await page.waitForTimeout(500);
  await home();
  check((await pills().count()) === 3, 'continuar una en espera no pierde ninguna (siguen 3)');
  check((await pills().first().locator('a.primary').count()) === 1, 'la primera aviso es la activa (enlaza a hacerlo)');

  // sobrevive a recargar
  await page.reload();
  await page.getByRole('button', { name: /Crear simulacro/ }).first().waitFor();
  await page.waitForTimeout(500);
  check((await pills().count()) === 3, 'al recargar siguen las 3 avisos');

  // descartar una en espera: pide confirmación y solo quita esa
  await pills().nth(2).getByRole('button', { name: /^Descartar/ }).click();
  await page.locator('.sheet').getByRole('button', { name: 'Descartar', exact: true }).click();
  await page.waitForTimeout(500);
  check((await pills().count()) === 2, 'descartar una deja las otras 2');
  // descartar la activa
  await pills().first().getByRole('button', { name: /^Descartar/ }).click();
  await page.locator('.sheet').getByRole('button', { name: 'Descartar', exact: true }).click();
  await page.waitForTimeout(500);
  check((await pills().count()) === 1, 'descartar la activa deja la que quedaba en espera');
  check(errors.length === 0, 'sin errores de página ' + errors.join(' | '));
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
