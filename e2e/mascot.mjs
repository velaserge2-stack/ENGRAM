// Mascota GREX: 5 modos + variantes + 24/32 px, 7 estados, acento vs monocromo, reducedMotion, 0 consola/red externa.
//   PLAYWRIGHT_PATH=/ruta/a/playwright node e2e/mascot.mjs   (PORT=4178; capturas en e2e/out/mascot-grex.png y mascot-reduced.png)
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const pw = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const PORT = Number(process.env.PORT) || 4178;
const BASE = `http://localhost:${PORT}`;
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const MODES = ['tutor', 'examinador', 'investigador', 'creador', 'analista'];
const STATES = ['idle', 'listening', 'thinking', 'responding', 'joy', 'error', 'sleep'];

const server = await createServer({ server: { port: PORT, strictPort: true }, logLevel: 'silent' });
await server.listen();

let browserType = pw[process.env.BROWSER || 'webkit'];
let browser;
const CHROMIUM_ARGS = { args: ['--disable-features=LocalNetworkAccessChecks'] };
try {
  browser = await browserType.launch(browserType === pw.chromium ? CHROMIUM_ARGS : {});
} catch {
  console.warn('WebKit no disponible; usando Chromium');
  browserType = pw.chromium;
  browser = await browserType.launch(CHROMIUM_ARGS);
}
console.log('Navegador:', browserType.name());

let bad = 0;
const check = (cond, msg) => {
  if (!cond) {
    bad++;
    console.error('  ✗ FALLA:', msg);
  } else {
    console.log('  ✓', msg);
  }
};

try {
  for (const reduced of [false, true]) {
    const ctx = await browser.newContext({
      colorScheme: 'light',
      reducedMotion: reduced ? 'reduce' : 'no-preference',
      viewport: { width: 960, height: 540 },
    });
    const page = await ctx.newPage();
    const consoleErrors = [];
    const externalReqs = [];
    page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
    page.on('pageerror', (e) => consoleErrors.push(String(e)));
    page.on('request', (req) => {
      const u = req.url();
      if (!u.startsWith(BASE + '/') && u !== BASE && !u.startsWith('data:') && !u.startsWith('blob:')) externalReqs.push(u);
    });

    await page.route(`${BASE}/mascot.html`, (route) =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"></head><body style="margin:0"><div id="m"></div></body></html>',
      }),
    );

    await page.goto(`${BASE}/mascot.html`);
    await page.evaluate(async () => {
      const { mountShowcase } = await import('/e2e/mascot-mount.mjs');
      mountShowcase(document.getElementById('m'));
    });
    await page.waitForTimeout(700);

    const res = await page.evaluate(({ modes, states }) => {
      const svgs = [...document.querySelectorAll('svg.mascot.grex')];
      const foundModes = new Set(svgs.map((s) => s.getAttribute('data-mode')));
      const foundStates = new Set(svgs.map((s) => s.getAttribute('data-state')));
      const smallOk = svgs
        .filter((s) => Number(s.getAttribute('width')) <= 36)
        .every((s) => s.querySelector('.acc')?.getAttribute('data-small') === '1');
      const largeOk = svgs
        .filter((s) => Number(s.getAttribute('width')) > 36)
        .every((s) => s.querySelector('.acc')?.getAttribute('data-small') === null);
      const smallCount = svgs.filter((s) => Number(s.getAttribute('width')) <= 36).length;
      const anims = document.getAnimations().filter((a) => a.effect?.target?.closest?.('.mascot')).length;
      const socraticOk = Boolean(document.querySelector('.grex .soc') && document.querySelector('.grex .qm'));
      const clinicaOk = Boolean(document.querySelector('.grex .steth'));
      const accentEl = document.querySelector('.grex.acento');
      const accentColor = accentEl ? getComputedStyle(accentEl).getPropertyValue('--acc-fill').trim() : '';
      return {
        missingModes: modes.filter((m) => !foundModes.has(m)),
        missingStates: states.filter((s) => !foundStates.has(s)),
        smallOk,
        largeOk,
        smallCount,
        anims,
        socraticOk,
        clinicaOk,
        accentColor,
      };
    }, { modes: MODES, states: STATES });

    const tag = reduced ? 'reduced' : 'motion';
    check(res.missingModes.length === 0, `[${tag}] 5 modos presentes`);
    check(res.missingStates.length === 0, `[${tag}] 7 estados presentes`);
    check(res.smallCount >= 2 && res.smallOk && res.largeOk, `[${tag}] data-small="1" solo en <= 36 px (${res.smallCount})`);
    check(res.socraticOk && res.clinicaOk, `[${tag}] variantes socratic y clinica`);
    check(res.accentColor === '#34c759', `[${tag}] acento --acc-fill=${res.accentColor}`);
    if (reduced) check(res.anims === 0, `[reduced] 0 animaciones (${res.anims})`);
    else check(res.anims > 0, `[motion] animaciones activas (${res.anims})`);
    check(consoleErrors.length === 0, `[${tag}] 0 errores de consola` + (consoleErrors.length ? ': ' + consoleErrors.join(' | ') : ''));
    check(externalReqs.length === 0, `[${tag}] 0 peticiones de red externas` + (externalReqs.length ? ': ' + externalReqs.join(' | ') : ''));

    await page.screenshot({ path: `${OUT}${reduced ? 'mascot-reduced.png' : 'mascot-grex.png'}`, fullPage: true });
    await ctx.close();
  }
} finally {
  await browser?.close();
  await server.close();
}

console.log(bad ? `${bad} fallo(s)` : 'mascot e2e OK');
process.exit(bad ? 1 : 0);
