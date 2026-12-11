import { render } from 'preact';
import { App } from './app';
import { loadSettings } from './lib/settings';
import { deviceLang, errMsg, loadLang, setLang, t } from './i18n';
import { migrateNexusOrigin } from './lib/nexus-migrate';
import { perf } from './lib/perf';
import { requestPersist } from './lib/storage';
import { registerSW } from './sw-register';
import { applyTheme, trackKeyboard, trackPhone } from './theme';
import { openVault } from './vault/open';
import { walk } from './vault/util';
import './theme-cristal.css';

let langSet = false;
// modo demo (bóveda en memoria, sin red; src/demo/): SOLO dentro de un iframe y con `?demo=1`. Como página normal no arranca,
// para que nadie crea que guarda en el origen real (todo se perdería al recargar).
const demo = new URLSearchParams(location.search).get('demo') === '1' && window.top !== window;

async function boot() {
  trackKeyboard();
  trackPhone();
  const initLang = deviceLang();
  await loadLang(initLang);
  setLang(initLang);
  const d = demo ? await (await import('./demo/boot')).openDemo() : null;
  if (!d) registerSW();
  const opened = d?.opened ?? (await openVault());
  await migrateNexusOrigin(opened.vault, typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0').catch((e) => console.error('nexus-migrate:', e));
  const settings = d?.settings ?? (await loadSettings(opened.vault));
  if (perf.on) void import('./lib/perfhooks').then((m) => m.install(opened.vault)); // solo con ?perf
  const l = settings.lang || initLang;
  if (l !== initLang) { await loadLang(l); setLang(l); }
  langSet = true;
  applyTheme(settings);
  if (settings.welcomeDone && !d) void requestPersist();
  const hasData = (await walk(opened.vault, 'decks')).length + (await walk(opened.vault, 'notes')).length > 0;
  const root = document.getElementById('app')!;
  root.textContent = '';
  render(<App opened={opened} initialSettings={settings} hasData={hasData} />, root);
  if (d) void import('./demo/boot').then((m) => m.announce());
}

boot().catch(async (e) => {
  console.error(e);
  const root = document.getElementById('app')!;
  if (!langSet) {
    const l = deviceLang();
    await loadLang(l).catch(() => {});
    setLang(l);
  }
  root.innerHTML = '<div style="padding:40px;font-family:system-ui"><h1></h1><p></p></div>';
  root.querySelector('h1')!.textContent = t('main.no_se_pudo_abrir_la_boveda');
  root.querySelector('p')!.textContent = errMsg(e);
});
