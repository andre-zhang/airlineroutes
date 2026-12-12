import { useMemo, useState } from 'react';
import type { AirportDb } from '../lib/airports';
import { aircraftLabel } from '../lib/aircraft';
import { addDays, DAYS, MONTHS_SHORT, nowIn, parseYmd, weekday, ymdString, type YMD } from '../lib/time';
import { airlineCode, arrivalLocal, convertMinutes, gateFor, homeZone, operatesOn, timetable, type Leg } from '../lib/timetable';
import { rotationSignature, tailFor } from '../lib/rotations';
import type { Airline } from '../lib/types';
import { linkHandler, navigate } from '../router';
import { Clock, TimeToggle, useTimeMode } from '../components/Time';

type Kind = 'dep' | 'arr';

interface Row {
  leg: Leg;
  depDate: YMD;
  /** Local minutes at the board's airport on the board's date. */
  time: number;
  other: string;
}

export function boardRows(airline: Airline, db: AirportDb, airport: string, date: YMD, kind: Kind): Row[] {
  const tt = timetable(airline, db);
  const rows: Row[] = [];
  for (const leg of tt.legs) {
    if (kind === 'dep') {
      if (leg.from !== airport || !operatesOn(leg, date, airline.seasons)) continue;
      rows.push({ leg, depDate: date, time: leg.dep, other: leg.to });
    } else {
      if (leg.to !== airport) continue;
      // Arrivals today may have left up to two days earlier (or the next day, crossing the date line).
      for (const k of [-1, 0, 1, 2]) {
        const depDate = addDays(date, -k);
        if (!operatesOn(leg, depDate, airline.seasons)) continue;
        const arr = arrivalLocal(leg, db, depDate);
        if (Math.floor(arr / 1440) !== k) continue;
        rows.push({ leg, depDate, time: arr - k * 1440, other: leg.from });
      }
    }
  }
  return rows.sort((a, b) => a.time - b.time || a.leg.num - b.leg.num);
}

export function BoardTab({ airline, db, airport }: { airline: Airline; db: AirportDb; airport?: string }) {
  const home = homeZone(airline, db);
  const [mode] = useTimeMode();
  const airports = useMemo(() => {
    const set = new Set(airline.routes.flatMap((r) => [r.from, r.to]));
    const hubs = airline.hubs.filter((h) => set.has(h));
    return [...hubs, ...[...set].filter((c) => !hubs.includes(c)).sort()];
  }, [airline.routes, airline.hubs]);
  // Default to the main hub, else the airport with the most routes.
  const busiest = useMemo(() => {
    if (airline.hubs.length) return airports[0];
    const n = new Map<string, number>();
    for (const r of airline.routes) for (const c of [r.from, r.to]) n.set(c, (n.get(c) || 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  }, [airports, airline.routes, airline.hubs]);
  const code = airport && airports.includes(airport) ? airport : busiest;
  const ap = code ? db.byCode.get(code) : undefined;
  const [kind, setKind] = useState<Kind>('dep');
  const [dateStr, setDateStr] = useState(() => ymdString(nowIn(ap?.tz || home.tz).ymd));
  const date = parseYmd(dateStr) || nowIn(home.tz).ymd;

  const rows = useMemo(() => (code ? boardRows(airline, db, code, date, kind) : []), [airline, db, code, dateStr, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = airline.rotations && airline.rotations.signature === rotationSignature(airline) ? airline.rotations : undefined;

  if (!code || !ap) return <div className="page muted">No routes.</div>;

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
  const go = (to: string) => navigate(`/${airline.slug}/board/${to}`);

  return (
    <div className="page board-page">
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
            {kind === 'dep' ? 'Departures' : 'Arrivals'} · {ap.city || ap.name} <span className="mono">{code}</span>
          </span>
          <span className="mono">
            {DAYS[weekday(date.y, date.m, date.d)]} {date.d} {MONTHS_SHORT[date.m - 1]}
            {mode === 'home' && ` · ${home.label} time`}
          </span>
        </div>
        {rows.length === 0 ? (
          <p className="board-empty">No flights.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th className="b-time">Time</th>
                <th className="b-flt">Flight</th>
                <th className="b-city">{kind === 'dep' ? 'To' : 'From'}</th>
                <th className="m-hide">Aircraft</th>
                {fresh && <th className="m-hide">Reg</th>}
                <th className="b-gate">Gate</th>
                <th className="b-status">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ leg, depDate, time, other }) => {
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
                      {o?.city || o?.name} <span className="dim">{other}</span>
                    </td>
                    <td className="m-hide">{aircraftLabel(leg.aircraft) || '—'}</td>
                    {fresh && <td className="m-hide">{tailFor(fresh, leg.num, weekday(depDate.y, depDate.m, depDate.d)) || ''}</td>}
                    <td>{gateFor(leg, code, db, airline.hubs)}</td>
                    <td className="status">{status(time)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
