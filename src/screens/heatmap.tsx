import { locale, t, tn } from '../i18n';
import { ChevronLeft, ChevronRight } from 'lucide-preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { addDays, daysBetween, heatLevels, heatWeeks, streaks, weekdayMon } from '../lib/days';
import { type DayAct, studyMs } from '../lib/stats';
import { Segmented, Sheet } from '../ui/kit';
import { useApp } from '../state';

const month = (key: string) => new Intl.DateTimeFormat(locale(), { month: 'short', timeZone: 'UTC' }).format(new Date(key + 'T12:00:00Z')).replace('.', '');

/** Mapa de calor (SPEC §9b A): métrica tarjetas/minutos, navegación por año, detalle al tocar. */
export function Heatmap(props: { act: Map<string, DayAct>; today: string; byDeck?: (day: string) => [string, number][] }) {
  const app = useApp();
  const [metric, setMetric] = useState<'cards' | 'min'>('cards');
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // proporcional (D12): desde la primera actividad, mín. 8 semanas y máx. 12 meses
  const firstAct = [...props.act].filter(([, v]) => v.cards > 0 || studyMs(v) > 0).map(([k]) => k).sort()[0];
  const weeks = heatWeeks(firstAct, props.today, full);
  const end = addDays(props.today, -offset * 371);
  const lastMon = addDays(end, -weekdayMon(end));
  const start = addDays(lastMon, -(weeks - 1) * 7);
  const val = (d: string) => (metric === 'cards' ? props.act.get(d)?.cards ?? 0 : Math.round(studyMs(props.act.get(d)) / 60000));
  const values = new Map([...props.act.keys()].map((k) => [k, val(k)]));
  const lv = heatLevels(values);
  const counts = new Map([...props.act].map(([k, v]) => [k, v.cards]));
  const st = streaks(counts, props.today, app.settings.streakMin);
  const first = [...counts.keys()].sort()[0];
  const span = first ? daysBetween(first, props.today) + 1 : 0;
  useEffect(() => {
    if (ref.current) ref.current.scrollLeft = ref.current.scrollWidth;
  }, [offset, weeks]);
  const cells: preact.JSX.Element[] = [];
  for (let w = 0; w < weeks; w++) {
    const wk = addDays(start, w * 7);
    const showM = w === 0 || wk.slice(5, 7) !== addDays(wk, -7).slice(5, 7);
    cells.push(<span class="m" style={{ gridColumn: w + 1 }}>{showM ? month(wk) : ''}</span>);
    for (let d = 0; d < 7; d++) {
      const day = addDays(wk, d);
      const n = values.get(day) ?? 0;
      cells.push(<button type="button" class={`c${day > props.today ? ' future' : ''}${day === props.today ? ' today' : ''}`} data-l={lv(n)} style={{ gridColumn: w + 1 }} aria-label={`${day}: ${metric === 'cards' ? tn('plural.cards', n) : `${n} ${t('unit.min')}`}`} onClick={() => setOpen(day)} />);
    }
  }
  const a = open ? props.act.get(open) : null;
  return (
    <section class={`glass panel heat-panel${full ? '' : ' fit'}`} aria-label={t('today.mapa_de_adherencia')}>
      <div class="panel-h wrap">
        <h2>{t('heatmap.adherencia')}</h2>
        <div class="row wrap">
          <Segmented label={t('heatmap.metrica')} value={metric} onChange={setMetric} options={[['cards', t('heatmap.tarjetas')], ['min', t('heatmap.minutos')]]} />
          <button type="button" class="btn small" aria-pressed={full} onClick={() => (setFull(!full), setOffset(0))}>{full ? t('heatmap.ver_proporcional') : t('heatmap.ver_ano_completo')}</button>
          {full && (
            <div class="row" role="group" aria-label={t('heatmap.ano')}>
              <button type="button" class="btn icon small" aria-label={t('heatmap.ano_anterior')} onClick={() => setOffset(offset + 1)}><ChevronLeft size={16} /></button>
              <button type="button" class="btn icon small" aria-label={t('heatmap.volver_a_hoy')} onClick={() => setOffset(0)} disabled={offset === 0}>○</button>
              <button type="button" class="btn icon small" aria-label={t('heatmap.ano_siguiente')} onClick={() => setOffset(Math.max(0, offset - 1))} disabled={offset === 0}><ChevronRight size={16} /></button>
            </div>
          )}
        </div>
      </div>
      <div class={`heat${full ? '' : ' prop'}`} ref={ref} role="group" aria-label={t('heatmap.actividad_por_dia_hasta_end', { end: end })}>{cells}</div>
      <div class="row wrap" style={{ justifyContent: 'space-between', marginTop: '8px' }}>
        <span class="foot">{t('heatmap.dias_estudiados_daysstudied', { daysStudied: st.daysStudied })}{span ? ` (${Math.round((st.daysStudied / span) * 100)} %)` : ''}{' '}{t('heatmap.racha_mas_larga_longest_racha_actual', { longest: st.longest, current: st.current })}{st.todayCounts ? t('heatmap.hoy_ya_cuenta') : ''}</span>
        <span class="legend" aria-hidden="true">{t('heatmap.menos')} {[0, 1, 2, 3, 4].map((l) => <span class="c" data-l={l} />)}{' '}{t('design.mas')}</span>
      </div>
      {open && (
        <Sheet title={new Intl.DateTimeFormat(locale(), { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(open + 'T12:00:00Z'))} onClose={() => setOpen(null)}>
          <div class="stack-s">
            <div class="kv"><span class="k">{t('heatmap.tarjetas')}</span><span class="v">{a?.cards ?? 0}</span></div>
            <div class="kv"><span class="k">{t('heatmap.minutos_de_estudio')}</span><span class="v">{Math.round(studyMs(a ?? undefined) / 60000)}</span></div>
            <div class="kv"><span class="k">{t('heatmap.enfoque_pomodoro')}</span><span class="v">{Math.round((a?.focusMs ?? 0) / 60000)} {t('unit.min')}</span></div>
            <div class="kv"><span class="k">{t('calendar.simulacros')}</span><span class="v">{Math.round((a?.examMs ?? 0) / 60000)} {t('unit.min')}</span></div>
            {props.byDeck?.(open).map(([d, n]) => <div class="kv"><span class="k" data-user-content>{d}</span><span class="v">{n}</span></div>)}
          </div>
        </Sheet>
      )}
    </section>
  );
}
