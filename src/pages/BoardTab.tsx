import { useMemo, useState } from 'react';
import { AirportLink } from '../components/AirportLink';
import type { AirportDb } from '../lib/airports';
import { aircraftLabel } from '../lib/aircraft';
import { DAYS, MONTHS_SHORT, nowIn, parseYmd, weekday, ymdString } from '../lib/time';
import { airlineCode, convertMinutes, homeZone } from '../lib/timetable';
import { boardRows, gatePlan, type Kind } from '../lib/gates';
import { rotationSignature, tailFor } from '../lib/rotations';
import type { Airline } from '../lib/types';
import { linkHandler, navigate } from '../router';
import { Clock, TimeToggle, useTimeMode } from '../components/Time';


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
  const gates = useMemo(() => (code ? gatePlan(airline, db, code, date) : new Map<string, string>()), [airline, db, code, dateStr]); // eslint-disable-line react-hooks/exhaustive-deps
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
            {kind === 'dep' ? 'Departures' : 'Arrivals'} ·{' '}
            <AirportLink slug={airline.slug} code={code}>
              {ap.city || ap.name} <span className="mono">{code}</span>
            </AirportLink>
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
                const gate = gates.get(`${kind}|${leg.num}|${ymdString(depDate)}`) || '';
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
                    {fresh && <td className="m-hide">{tailFor(fresh, leg.num, weekday(depDate.y, depDate.m, depDate.d)) || ''}</td>}
                    <td>{gate}</td>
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
