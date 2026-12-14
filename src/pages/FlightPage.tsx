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
import { cabinOn, cabinTotal } from '../lib/cabins';
import { RouteMap } from '../components/RouteMap';
import { daysLabel } from '../components/RouteTimetable';
import { Clock, TimeToggle, useTimeMode } from '../components/Time';

const CLASS = { j: 'J', w: 'W', y: 'Y' } as const;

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
          <a href={`/${airline.slug}/airports`} onClick={linkHandler(`/${airline.slug}/airports`)}>
            Airports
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
  const editHref = `/${airline.slug}?route=${leg.route.id}`;
  const km = formatDistance(distanceKm(a.lat, a.lon, b.lat, b.lon), airline.units);
  const pair = legByNum(airline, db, leg.pairNum);
  const pairFrom = pair ? db.byCode.get(pair.from)! : a;
  const pairTo = pair ? db.byCode.get(pair.to)! : b;
  const pairArr = pair ? arrivalLocal(pair, db, today) : 0;

  const upcoming = [];
  for (let i = 0; i < 60 && upcoming.length < 7; i++) {
    const d = addDays(today, i);
    if (operatesOn(leg, d, airline.seasons)) upcoming.push(d);
  }

  // Gates change day to day: show the next day it flies.
  const gateDay = upcoming[0] || today;
  const nextTail = fresh && upcoming[0] ? tailFor(fresh, leg.num, weekday(gateDay.y, gateDay.m, gateDay.d)) : undefined;

  return (
    <div className="flight-page">
      <div className="flight-head">
        <div className="fh-top">
          <span className="flight-no mono">
            {code} {leg.num}
          </span>
          <span className="fh-sub">{daysLabel(leg.days)}{season ? ` · ${season.name}` : ''}</span>
          <span className="spacer" />
          <TimeToggle homeLabel={home.label} dark />
        </div>
        <div className="fh-route">
          <AirportLink slug={airline.slug} code={a.iata} className="fh-ap">
            <span className="fh-code mono">{a.iata}</span>
            <span className="fh-city">{a.city || a.name}</span>
          </AirportLink>
          <div className="fh-path" aria-label={`${formatDuration(leg.block)}, ${km}`}>
            <span className="fh-block">{formatDuration(leg.block)}</span>
            <span className="fh-line" aria-hidden>
              <i />
              <b>✈</b>
              <i />
            </span>
            <span className="fh-km">{km}</span>
          </div>
          <AirportLink slug={airline.slug} code={b.iata} className="fh-ap fh-to">
            <span className="fh-code mono">{b.iata}</span>
            <span className="fh-city">{b.city || b.name}</span>
          </AirportLink>
        </div>
      </div>
      <div className="flight-body">
        <div className="flight-info">
          <div className="fp-times">
            <div>
              <div className="fp-label">Departs</div>
              <div className="fp-time">
                <Clock min={show(leg.dep, a.tz)} />
              </div>
              <span className="gate-chip">Gate {depGate(airline, db, leg, gateDay)}</span>
            </div>
            <div className="fp-to">
              <div className="fp-label">Arrives</div>
              <div className="fp-time">
                <Clock min={show(arr, b.tz)} />
              </div>
              <span className="gate-chip">Gate {arrGate(airline, db, leg, gateDay)}</span>
            </div>
          </div>

          <section className="fp-section">
            <div className="fp-label">Aircraft</div>
            {ac ? (
              <>
                <div className="fp-ac">
                  <span className="fp-ac-model">{aircraftLabel(ac.id)}</span>
                  <span className="muted">{ac.manufacturer}</span>
                  {layout?.kind === 'premium' && <span className="tag premium">Premium heavy</span>}
                </div>
                {layout?.cabin ? (
                  <div className="cabin-bar" aria-label={`${cabinTotal(layout.cabin)} seats`}>
                    {(['j', 'w', 'y'] as const)
                      .filter((k) => layout.cabin![k])
                      .map((k) => (
                        <span key={k} className={`cb-${k}`} style={{ flexGrow: layout.cabin![k] }}>
                          {CLASS[k]} {layout.cabin![k]}
                        </span>
                      ))}
                  </div>
                ) : null}
                <div className="muted">{layout?.cabin ? cabinTotal(layout.cabin) : ac.seats} seats{nextTail ? ` · next: ${nextTail}` : ''}</div>
              </>
            ) : (
              <div className="warn-text">Unassigned</div>
            )}
          </section>

          <section className="fp-section">
            <div className="fp-label">Operates</div>
            <div className="day-pills">
              {DAYS.map((d, i) => (
                <span key={d} className={leg.days.includes(i) ? 'on' : ''}>
                  {d}
                </span>
              ))}
            </div>
            {season && <div className="muted">{season.name} · {formatMonths(season.months)}</div>}
          </section>

          {pair && (
            <a className="fp-pair" href={pairHref} onClick={linkHandler(pairHref)}>
              <span className="fp-label">{leg.dir === 'out' ? 'Return' : 'Outbound'}</span>
              <span className="mono strong">
                {code} {pair.num}
              </span>
              <span>
                {pair.from} <Clock min={show(pair.dep, pairFrom.tz)} /> → {pair.to} <Clock min={show(pairArr, pairTo.tz)} />
              </span>
              <span className="fp-go" aria-hidden>›</span>
            </a>
          )}

          <section className="fp-section">
            <div className="fp-label">Next flights</div>
            <Upcoming days={upcoming} row={(d) => {
              const arrD = arrivalLocal(leg, db, d);
              const tail = fresh ? tailFor(fresh, leg.num, weekday(d.y, d.m, d.d)) : undefined;
              return { dep: show(leg.dep, a.tz, d), arr: show(arrD, b.tz, d), tail: tail || '' };
            }} />
          </section>

          <a className="button fp-edit" href={editHref} onClick={linkHandler(editHref)}>
            Edit schedule
          </a>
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
