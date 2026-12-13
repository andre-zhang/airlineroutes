import type { AirportDb } from '../lib/airports';
import { AirportLink } from '../components/AirportLink';
import { aircraftById, aircraftLabel } from '../lib/aircraft';
import { distanceKm, formatDistance, formatDuration } from '../lib/geo';
import { formatMonths } from '../lib/schedule';
import { addDays, DAYS, formatYmd, nowIn, weekday, ymdString } from '../lib/time';
import { arrGate, depGate } from '../lib/gates';
import { airlineCode, arrivalLocal, convertMinutes, homeZone, operatesOn, legByNum } from '../lib/timetable';
import { rotationSignature, tailFor } from '../lib/rotations';
import type { Airline } from '../lib/types';
import { linkHandler } from '../router';
import { useSort } from '../lib/useSort';
import type { YMD } from '../lib/time';
import { cabinOn, cabinText, cabinTotal } from '../lib/cabins';
import { RouteMap } from '../components/RouteMap';
import { Clock, TimeToggle, useTimeMode } from '../components/Time';

export function FlightPage({ airline, db, num }: { airline: Airline; db: AirportDb; num: number }) {
  const [mode] = useTimeMode();
  const home = homeZone(airline, db);
  const code = airlineCode(airline);
  const leg = legByNum(airline, db, num);
  if (!leg)
    return (
      <div className="page">
        <h2>
          {code} {Number.isFinite(num) ? num : ''}
        </h2>
        <p>
          No such flight.{' '}
          <a href={`/${airline.slug}/board`} onClick={linkHandler(`/${airline.slug}/board`)}>
            Boards
          </a>
        </p>
      </div>
    );

  const a = db.byCode.get(leg.from)!;
  const b = db.byCode.get(leg.to)!;
  const today = nowIn(a.tz).ymd;
  const show = (min: number, tz: string, date = today) => (mode === 'home' ? convertMinutes(min, tz, home.tz, date) : min);
  const arr = arrivalLocal(leg, db, today);
  const season = leg.seasonId ? airline.seasons.find((s) => s.id === leg.seasonId) : undefined;
  const fresh = airline.rotations && airline.rotations.signature === rotationSignature(airline) ? airline.rotations : undefined;
  const ac = aircraftById(leg.aircraft);
  const pairHref = `/${airline.slug}/flight/${leg.pairNum}`;
  const layout = ac ? cabinOn(airline, ac.id, leg.route) : undefined;
  const seatsLine = layout?.cabin
    ? `${cabinTotal(layout.cabin)} seats (${cabinText(layout.cabin)})${layout.kind === 'premium' ? ' · Premium heavy' : ''}`
    : `${ac?.seats} seats`;
  const editHref = `/${airline.slug}?route=${leg.route.id}`;

  const upcoming = [];
  for (let i = 0; i < 60 && upcoming.length < 7; i++) {
    const d = addDays(today, i);
    if (operatesOn(leg, d, airline.seasons)) upcoming.push(d);
  }

  // Gates change day to day: show the next day it flies.
  const gateDay = upcoming[0] || today;

  return (
    <div className="flight-page">
      <div className="flight-head">
        <span className="flight-no mono">
          {code} {leg.num}
        </span>
        <span>
          <AirportLink slug={airline.slug} code={a.iata}>
            {a.city || a.name} <span className="mono">{a.iata}</span>
          </AirportLink>{' '}
          →{' '}
          <AirportLink slug={airline.slug} code={b.iata}>
            {b.city || b.name} <span className="mono">{b.iata}</span>
          </AirportLink>
        </span>
        <span className="spacer" />
        <TimeToggle homeLabel={home.label} dark />
      </div>
      <div className="flight-body">
        <div className="flight-info">
          <div className="legs">
            <div>
              <div className="lbl">Departs {a.iata}</div>
              <div className="big">
                <Clock min={show(leg.dep, a.tz)} />
              </div>
              <div className="muted">Gate {depGate(airline, db, leg, gateDay)}</div>
            </div>
            <div className="mid">
              <div>{formatDuration(leg.block)}</div>
              <div className="muted">{formatDistance(distanceKm(a.lat, a.lon, b.lat, b.lon), airline.units)}</div>
            </div>
            <div>
              <div className="lbl">Arrives {b.iata}</div>
              <div className="big">
                <Clock min={show(arr, b.tz)} />
              </div>
              <div className="muted">Gate {arrGate(airline, db, leg, gateDay)}</div>
            </div>
          </div>

          <dl className="facts">
            <div>
              <dt>Aircraft</dt>
              <dd>{ac ? `${ac.manufacturer} ${aircraftLabel(ac.id)} · ${seatsLine}` : 'Unassigned'}</dd>
            </div>
            <div>
              <dt>Days</dt>
              <dd className="day-pills">
                {DAYS.map((d, i) => (
                  <span key={d} className={leg.days.includes(i) ? 'on' : ''}>
                    {d}
                  </span>
                ))}
              </dd>
            </div>
            {season && (
              <div>
                <dt>Season</dt>
                <dd>
                  {season.name} · {formatMonths(season.months)}
                </dd>
              </div>
            )}
            <div>
              <dt>{leg.dir === 'out' ? 'Return' : 'Outbound'}</dt>
              <dd>
                <a href={pairHref} onClick={linkHandler(pairHref)} className="mono">
                  {code} {leg.pairNum}
                </a>
              </dd>
            </div>
          </dl>

          <h4 className="bar">Next flights</h4>
          <Upcoming days={upcoming} row={(d) => {
            const arrD = arrivalLocal(leg, db, d);
            const tail = fresh ? tailFor(fresh, leg.num, weekday(d.y, d.m, d.d)) : undefined;
            return { dep: show(leg.dep, a.tz, d), arr: show(arrD, b.tz, d), tail: tail || '' };
          }} />

          <p>
            <a href={editHref} onClick={linkHandler(editHref)}>
              Edit schedule
            </a>
          </p>
        </div>
        <RouteMap
          db={db}
          routes={[{ route: leg.route, services: [leg.route.base] }]}
          hubs={airline.hubs}
          color={airline.color}
          units={airline.units}
          selectedId={leg.route.id}
          fitKey={`${leg.from}-${leg.to}`}
          className="map-flight"
        />
      </div>
    </div>
  );
}

function Upcoming({ days, row }: { days: YMD[]; row: (d: YMD) => { dep: number; arr: number; tail: string } }) {
  const rows = days.map((d) => ({ d, ...row(d) }));
  const uSort = useSort(rows, {
    date: (r) => ymdString(r.d),
    dep: (r) => r.dep,
    arr: (r) => r.arr,
    reg: (r) => r.tail,
  });
  return (
    <table className="list upcoming">
      <thead>
        <tr>
          {uSort.th('date', 'Date')}
          {uSort.th('dep', 'Dep')}
          {uSort.th('arr', 'Arr')}
          {uSort.th('reg', 'Reg')}
        </tr>
      </thead>
      <tbody>
        {uSort.sorted.map((r) => (
          <tr key={ymdString(r.d)}>
            <td>{formatYmd(r.d)}</td>
            <td>
              <Clock min={r.dep} />
            </td>
            <td>
              <Clock min={r.arr} />
            </td>
            <td className="mono">{r.tail}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
