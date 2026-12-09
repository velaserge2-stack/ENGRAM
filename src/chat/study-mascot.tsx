import { useEffect, useState } from 'preact/hooks';
import { t } from '../i18n';
import { askEvent } from './context';
import { Mascot, type MascotState } from './mascot';
import { loadPrefs, subscribePrefs, type Prefs } from './roles';

export function StudyMascot(p: { react: { kind: 'error' | 'thinking' | 'joy'; n: number } | null; pomoBreak: boolean; accent: boolean; deckPath?: string }) {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [active, setActive] = useState<'error' | 'thinking' | 'joy' | null>(null);

  useEffect(() => subscribePrefs(setPrefs), []);

  useEffect(() => {
    if (!p.react) {
      setActive(null);
      return;
    }
    setActive(p.react.kind);
    const t = setTimeout(() => setActive(null), 1600);
    return () => clearTimeout(t);
  }, [p.react?.n]);

  const st: MascotState = active ?? (p.pomoBreak ? 'sleep' : 'idle');
  return (
    <button type="button" class="study-mascot" aria-label={t('asist2.preguntar')} aria-haspopup="dialog" onClick={(e) => { e.currentTarget.blur(); dispatchEvent(askEvent(p.deckPath ? { kind: 'mazo', ref: p.deckPath } : { kind: 'espacio', ref: '' })); }}>
      <Mascot size={64} state={st} mode={prefs.role} socratic={prefs.socratic} level={prefs.level} accent={p.accent} />
    </button>
  );
}
