import { useMemo, useState } from 'react';
import { AirportLink } from '../components/AirportLink';
import type { AirportDb } from '../lib/airports';
import { aircraftLabel } from '../lib/aircraft';
import { DAYS, MONTHS_SHORT, nowIn, parseYmd, weekday, ymdString, type YMD } from '../lib/time';
import { airlineCode, convertMinutes, homeZone } from '../lib/timetable';
import { boardRows, gatePlan, type Kind } from '../lib/gates';
import { planFor, tailFor } from '../lib/rotations';
import type { Airline } from '../lib/types';
import { linkHandler, navigate } from '../router';
import { Clock, TimeToggle, useTimeMode } from '../components/Time';
import { useSort } from '../lib/useSort';
import { TailLink } from '../components/AircraftBits';


/** An airport's departures or arrivals for a day (shown on the airport's page). */
const BOARD_ROWS = 50;

export function Board({ airline, db, code }: { airline: Airline; db: AirportDb; code: string }) {
  const home = homeZone(airline, db);
  const [mode] = useTimeMode();
  const airports = useMemo(() => {
    const set = new Set(airline.routes.flatMap((r) => [r.from, r.to]));
    const hubs = airline.hubs.filter((h) => set.has(h));
    return [...hubs, ...[...set].filter((c) => !hubs.includes(c)).sort()];
  }, [airline.routes, airline.hubs]);
  const ap = db.byCode.get(code);
  const [kind, setKind] = useState<Kind>('dep');
  const [dateStr, setDateStr] = useState(() => ymdString(nowIn(ap?.tz || home.tz).ymd));
  const date = parseYmd(dateStr) || nowIn(home.tz).ymd;

  const rows = useMemo(() => (code ? boardRows(airline, db, code, date, kind) : []), [airline, db, code, dateStr, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const gates = useMemo(() => (code ? gatePlan(airline, db, code, date) : new Map<string, string>()), [airline, db, code, dateStr]); // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = !!planFor(airline, db, date.m);
  const tailOn = (num: number, d: YMD) => tailFor(planFor(airline, db, d.m), num, weekday(d.y, d.m, d.d));
  type Row = (typeof rows)[number];
  const gateOf = (r: Row) => gates.get(`${kind}|${r.leg.num}|${ymdString(r.depDate)}`) || '';
  const bSort = useSort(rows, {
    time: (r) => r.time,
    flight: (r) => r.leg.num,
    city: (r) => db.byCode.get(r.other)?.city || r.other,
    aircraft: (r) => aircraftLabel(r.leg.aircraft),
    reg: (r) => (fresh ? tailOn(r.leg.num, r.depDate) : '') || '',
    gate: gateOf,
    status: (r) => r.time, // status follows the clock
  });

  // Long days show 50 flights: from now on today (sorted by time), else from the start.
  const [allFor, setAllFor] = useState('');
  const viewKey = `${code}|${dateStr}|${kind}`;
  const showAll = allFor === viewKey;

  if (!ap) return null;

  const now = nowIn(ap.tz);
  const isToday = ymdString(now.ymd) === dateStr;
  const status = (t: number) => {
    if (!isToday) return '';
    const d = t - now.min;
    if (kind === 'arr') return d < 0 ? 'Landed' : d < 30 ? 'Approaching' : '';
    if (d < -15) return 'Departed';
    if (d < 0) return 'Closed';
    if (d < 40) return 'Boarding';
    if (d < 90) return 'Gate open';
    return '';
  };
  const show = (t: number) => (mode === 'home' ? convertMinutes(t, ap.tz, home.tz, date) : t);
  const go = (to: string) => navigate(`/${airline.slug}/airports/${to}`);
  let shown = bSort.sorted;
  if (!showAll && shown.length > BOARD_ROWS) {
    const byTime = !bSort.sort || (bSort.sort.key === 'time' && bSort.sort.dir === 1);
    let start = 0;
    if (isToday && byTime) {
      const i = shown.findIndex((r) => r.time >= now.min - 30);
      start = Math.max(0, Math.min(i < 0 ? shown.length : i, shown.length - BOARD_ROWS));
    }
    shown = shown.slice(start, start + BOARD_ROWS);
  }

  return (
    <div className="board-page">
      <div className="board-controls">
        <select aria-label="Airport" value={code} onChange={(e) => go(e.target.value)}>
          {airports.map((c) => (
            <option key={c} value={c}>
              {c} {db.byCode.get(c)?.city}
            </option>
          ))}
        </select>
        <input type="date" aria-label="Date" value={dateStr} onChange={(e) => e.target.value && setDateStr(e.target.value)} />
        <span className="seg" role="group" aria-label="Board">
          <button type="button" className={kind === 'dep' ? 'on' : ''} aria-pressed={kind === 'dep'} onClick={() => setKind('dep')}>
            Departures
          </button>
          <button type="button" className={kind === 'arr' ? 'on' : ''} aria-pressed={kind === 'arr'} onClick={() => setKind('arr')}>
            Arrivals
          </button>
        </span>
        <TimeToggle homeLabel={home.label} />
      </div>

      <div className="board">
        <div className="board-title">
          <span>
            <span className="board-kind">{kind === 'dep' ? 'Departures' : 'Arrivals'}</span> {ap.city || ap.name} <span className="mono">{code}</span>
          </span>
          <span className="mono">
            {DAYS[weekday(date.y, date.m, date.d)]} {date.d} {MONTHS_SHORT[date.m - 1]}
            {mode === 'home' && <span className="board-tz">{home.label} time</span>}
          </span>
        </div>
        {rows.length === 0 ? (
          <p className="board-empty">No flights.</p>
        ) : (
          <table>
            <thead>
              <tr>
                {bSort.th('time', 'Time', 'b-time')}
                {bSort.th('flight', 'Flight', 'b-flt')}
                {bSort.th('city', kind === 'dep' ? 'To' : 'From', 'b-city')}
                {bSort.th('aircraft', 'Aircraft', 'm-hide')}
                {fresh && bSort.th('reg', 'Reg', 'm-hide')}
                {bSort.th('gate', 'Gate', 'b-gate')}
                {bSort.th('status', 'Status', 'b-status')}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const { leg, depDate, time, other } = r;
                const gate = gateOf(r);
                const o = db.byCode.get(other);
                const href = `/${airline.slug}/flight/${leg.num}`;
                return (
                  <tr key={`${leg.num}-${ymdString(depDate)}`} onClick={() => navigate(href)}>
                    <td>
                      <Clock min={show(time)} />
                    </td>
                    <td className="flt">
                      <a href={href} onClick={linkHandler(href)}>
                        {airlineCode(airline)} {leg.num}
                      </a>
                    </td>
                    <td className="b-city">
                      <AirportLink slug={airline.slug} code={other}>
                        {o?.city || o?.name} <span className="dim">{other}</span>
                      </AirportLink>
                    </td>
                    <td className="m-hide">{aircraftLabel(leg.aircraft) || '—'}</td>
                    {fresh && (
                      <td className="m-hide">
                        {(() => {
                          const t = tailOn(leg.num, depDate);
                          return t ? <TailLink slug={airline.slug} tail={t} date={depDate} /> : '';
                        })()}
                      </td>
                    )}
                    <td>{gate}</td>
                    <td className="status">{status(time)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {shown.length < rows.length && (
          <button type="button" className="board-more" onClick={() => setAllFor(viewKey)}>
            View all {rows.length} flights
          </button>
        )}
      </div>
    </div>
  );
}
