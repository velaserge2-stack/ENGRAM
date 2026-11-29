import { describe, expect, it } from 'vitest';
import { fromICS, occurrences, toICS } from '../src/lib/ics';

const day = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** Bloque leído de un .ics (como llega de Google/Apple), hora flotante: DTSTART `AAAAMMDD`. */
const mk = (dt: string, rule: string) => fromICS(`BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:u@x\r\nDTSTART:${dt}T090000\r\nDTEND:${dt}T100000\r\nSUMMARY:S\r\nRRULE:${rule}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`)[0]!;
const occ = (dt: string, rule: string, from: string, to: string) => occurrences(mk(dt, rule), from, to, day).map((o) => o.date);

describe('RRULE mensual/anual con BY*', () => {
  it('BYMONTHDAY=15 desde el 5 de enero', () => {
    expect(occ('20260105', 'FREQ=MONTHLY;BYMONTHDAY=15;COUNT=4', '2026-01-01', '2026-12-31')).toEqual(['2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15']);
  });
  it('BYMONTHDAY=-1 no salta febrero ni abril; varios valores', () => {
    expect(occ('20260131', 'FREQ=MONTHLY;BYMONTHDAY=-1', '2026-01-01', '2026-05-31')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
    expect(occ('20260101', 'FREQ=MONTHLY;BYMONTHDAY=1,-1', '2026-02-01', '2026-03-31')).toEqual(['2026-02-01', '2026-02-28', '2026-03-01', '2026-03-31']);
  });
  it('29 y 31 se saltan en los meses que no los tienen; febrero bisiesto', () => {
    expect(occ('20270129', 'FREQ=MONTHLY;BYMONTHDAY=29', '2027-01-01', '2027-03-31')).toEqual(['2027-01-29', '2027-03-29']);
    expect(occ('20280129', 'FREQ=MONTHLY;BYMONTHDAY=29', '2028-01-01', '2028-03-31')).toEqual(['2028-01-29', '2028-02-29', '2028-03-29']);
    expect(occ('20260131', 'FREQ=MONTHLY;BYMONTHDAY=31', '2026-01-01', '2026-06-30')).toEqual(['2026-01-31', '2026-03-31', '2026-05-31']);
  });
  it('último día hábil con BYSETPOS=-1', () => {
    expect(occ('20260101', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', '2026-01-01', '2026-05-31')).toEqual(['2026-01-30', '2026-02-27', '2026-03-31', '2026-04-30', '2026-05-29']);
    expect(occ('20260101', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1', '2026-01-01', '2026-03-31')).toEqual(['2026-01-01', '2026-02-02', '2026-03-02']);
  });
  it('BYDAY con ordinal: 2TU y -1FR', () => {
    expect(occ('20260101', 'FREQ=MONTHLY;BYDAY=2TU', '2026-01-01', '2026-04-30')).toEqual(['2026-01-13', '2026-02-10', '2026-03-10', '2026-04-14']);
    expect(occ('20260101', 'FREQ=MONTHLY;BYDAY=-1FR', '2026-01-01', '2026-04-30')).toEqual(['2026-01-30', '2026-02-27', '2026-03-27', '2026-04-24']);
  });
  it('BYDAY sin ordinal = todos esos días del mes', () => {
    expect(occ('20260201', 'FREQ=MONTHLY;BYDAY=SU', '2026-02-01', '2026-02-28')).toEqual(['2026-02-01', '2026-02-08', '2026-02-15', '2026-02-22']);
  });
  it('YEARLY con BYMONTH y BYMONTHDAY', () => {
    expect(occ('20260105', 'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=10', '2026-01-01', '2028-12-31')).toEqual(['2026-03-10', '2027-03-10', '2028-03-10']);
    expect(occ('20260101', 'FREQ=YEARLY;BYMONTH=11;BYDAY=-1FR', '2026-01-01', '2027-12-31')).toEqual(['2026-11-27', '2027-11-26']);
    expect(occ('20260105', 'FREQ=YEARLY;INTERVAL=2', '2026-01-01', '2030-12-31')).toEqual(['2026-01-05', '2028-01-05', '2030-01-05']);
  });
  it('BYMONTH filtra en MONTHLY', () => {
    expect(occ('20260101', 'FREQ=MONTHLY;BYMONTH=2,4;BYMONTHDAY=1', '2026-01-01', '2026-12-31')).toEqual(['2026-02-01', '2026-04-01']);
  });
  it('COUNT cuenta ocurrencias reales (también con from posterior), INTERVAL y UNTIL', () => {
    expect(occ('20260105', 'FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15;COUNT=3', '2026-01-01', '2027-12-31')).toEqual(['2026-01-15', '2026-03-15', '2026-05-15']);
    expect(occ('20260105', 'FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15;COUNT=3', '2026-03-01', '2027-12-31')).toEqual(['2026-03-15', '2026-05-15']);
    expect(occ('20260101', 'FREQ=MONTHLY;BYDAY=2TU;COUNT=2', '2026-01-01', '2027-12-31')).toEqual(['2026-01-13', '2026-02-10']);
    expect(occ('20260101', 'FREQ=MONTHLY;INTERVAL=2;BYDAY=-1FR', '2026-01-01', '2026-12-31')).toEqual(['2026-01-30', '2026-03-27', '2026-05-29', '2026-07-31', '2026-09-25', '2026-11-27']);
    expect(occ('20260101', 'FREQ=MONTHLY;BYDAY=2TU;UNTIL=20260331', '2026-01-01', '2026-12-31')).toEqual(['2026-01-13', '2026-02-10', '2026-03-10']);
  });
  it('sin parámetros: igual que antes (mismo día del mes)', () => {
    expect(occ('20260131', 'FREQ=MONTHLY', '2026-01-01', '2026-05-31')).toEqual(['2026-01-31', '2026-03-31', '2026-05-31']);
  });
});

describe('RRULE DAILY con BYDAY y no soportados', () => {
  it('DAILY;BYDAY filtra', () => {
    expect(occ('20261102', 'FREQ=DAILY;BYDAY=MO,WE', '2026-11-01', '2026-11-15')).toEqual(['2026-11-02', '2026-11-04', '2026-11-09', '2026-11-11']);
    expect(occ('20261102', 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR;COUNT=6', '2026-11-01', '2026-11-30')).toEqual(['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-09']);
  });
  it('lo no soportado devuelve solo la ocurrencia base y se reexporta tal cual', () => {
    for (const rule of ['FREQ=YEARLY;BYWEEKNO=20;BYDAY=MO', 'FREQ=MONTHLY;BYYEARDAY=100', 'FREQ=DAILY;BYMONTHDAY=3', 'FREQ=MONTHLY;BYDAY=2XX', 'FREQ=YEARLY;BYDAY=20MO']) {
      expect(occ('20260105', rule, '2026-01-01', '2030-12-31')).toEqual(['2026-01-05']);
      expect(toICS([mk('20260105', rule)])).toContain(`RRULE:${rule}`);
    }
  });
  it('semanal sin cambios', () => {
    expect(occ('20261102', 'FREQ=WEEKLY;BYDAY=MO,WE;INTERVAL=2', '2026-11-01', '2026-11-30')).toEqual(['2026-11-02', '2026-11-04', '2026-11-16', '2026-11-18', '2026-11-30']);
  });
});

describe('RRULE con BYHOUR/BYMINUTE/BYSECOND (solo cambian la hora; se conserva la de DTSTART)', () => {
  it('WEEKLY;BYDAY=MO;BYHOUR=9 muestra todos los lunes', () => {
    expect(occ('20261102', 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9', '2026-11-01', '2026-11-30')).toEqual(['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
    expect(occ('20261102', 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9', '2027-01-01', '2027-01-12')).toEqual(['2027-01-04', '2027-01-11']);
  });
  it('DAILY;BYHOUR=9,15 muestra una ocurrencia por día', () => {
    expect(occ('20261102', 'FREQ=DAILY;BYHOUR=9,15;BYMINUTE=0', '2026-11-02', '2026-11-05')).toEqual(['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05']);
  });
  it('BYWEEKNO/BYYEARDAY siguen reduciendo a la ocurrencia base', () => {
    expect(occ('20260105', 'FREQ=YEARLY;BYWEEKNO=20;BYHOUR=9', '2026-01-01', '2030-12-31')).toEqual(['2026-01-05']);
  });
});
