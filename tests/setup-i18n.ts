import { loadLang } from '../src/i18n';

await Promise.all([loadLang('es'), loadLang('en'), loadLang('fr')]);
