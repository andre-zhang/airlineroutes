import type { AirportDb } from '../lib/airports';
import { AirportLink } from '../components/AirportLink';
import { aircraftById, aircraftLabel } from '../lib/aircraft';
import { distanceKm, formatDistance, formatDuration, TAXI_IN, TAXI_OUT } from '../lib/geo';
import { formatMonths } from '../lib/schedule';
import { addDays, DAYS, formatYmd, mod, nowIn, offsetOnDate, parseYmd, weekday, ymdString } from '../lib/time';
import { arrGate, depGate } from '../lib/gates';
import { airlineCode, arrivalLocal, convertMinutes, groundTimes, homeZone, operatesOn, legByNum, type Leg } from '../lib/timetable';
import { rotationSignature, tailFor, tailNeighbours } from '../lib/rotations';
import type { Airline } from '../lib/types';
import { linkHandler, navigate, useSearch } from '../router';
import { useSort } from '../lib/useSort';
import type { YMD } from '../lib/time';
import { cabinOn, cabinTotal } from '../lib/cabins';
import { CabinBar, TailLink } from '../components/AircraftBits';
import { RouteMap } from '../components/RouteMap';
import { daysLabel } from '../components/RouteTimetable';
import { Clock, TimeToggle, useTimeMode } from '../components/Time';

export function FlightPage({ airline, db, num }: { airline: Airline; db: AirportDb; num: number }) {
  const [mode] = useTimeMode();
  const search = useSearch();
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
  const ground = groundTimes(leg.aircraft);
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

  // ?date= picks the day (e.g. following one aircraft from flight to flight); else the next day it flies.
  const asked = parseYmd(new URLSearchParams(search).get('date') || '');
  const start = asked && operatesOn(leg, asked, airline.seasons) ? asked : today;
  const upcoming = [];
  for (let i = 0; i < 60 && upcoming.length < 7; i++) {
    const d = addDays(start, i);
    if (operatesOn(leg, d, airline.seasons)) upcoming.push(d);
  }
  const sel = upcoming[0] || today;
  const gateDay = sel; // gates change day to day
  const selKey = ymdString(sel);
  const nb = fresh && upcoming[0] ? tailNeighbours(fresh, leg.num, weekday(sel.y, sel.m, sel.d)) : undefined;
  const hop = (id: string | undefined, dir: 1 | -1) => {
    if (!id) return undefined;
    const [n, wd] = id.split('@').map(Number);
    const other = legByNum(airline, db, n);
    if (!other) return undefined;
    const date = neighbourDate(db, leg, sel, other, wd, dir);
    return { leg: other, date, href: `/${airline.slug}/flight/${n}?date=${ymdString(date)}` };
  };
  const prevHop = hop(nb?.prev, -1);
  const nextHop = hop(nb?.next, 1);
  const selectDay = (d: YMD) => navigate(`/${airline.slug}/flight/${leg.num}?date=${ymdString(d)}`, true);

  return (
    <div className="flight-page">
      <div className="flight-head">
        <div className="fh-top">
          <span className="flight-no mono">
            {code} {leg.num}
          </span>
          <span className="fh-sub">
            {daysLabel(leg.days)} {season && <span className="fh-season">{season.name}</span>}
          </span>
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
              <dl className="fp-steps">
                <dt>Boarding</dt>
                <dd><Clock min={show(leg.dep - ground.board, a.tz)} /></dd>
                <dt>Takeoff</dt>
                <dd><Clock min={show(leg.dep + TAXI_OUT, a.tz)} /></dd>
              </dl>
            </div>
            <div className="fp-to">
              <div className="fp-label">Arrives</div>
              <div className="fp-time">
                <Clock min={show(arr, b.tz)} />
              </div>
              <span className="gate-chip">Gate {arrGate(airline, db, leg, gateDay)}</span>
              <dl className="fp-steps">
                <dt>Landing</dt>
                <dd><Clock min={show(arr - TAXI_IN, b.tz)} /></dd>
                <dt>Everyone off</dt>
                <dd><Clock min={show(arr + ground.deplane, b.tz)} /></dd>
              </dl>
            </div>
          </div>

          <section className="fp-section">
            <div className="fp-label">Aircraft{nb ? ` on ${formatYmd(sel)}` : ''}</div>
            {ac ? (
              <>
                <div className="fp-ac">
                  {nb && <TailLink slug={airline.slug} tail={nb.tail} className="fp-reg mono" />}
                  <span className={nb ? 'fp-ac-type' : 'fp-ac-model'}>{aircraftLabel(ac.id)}</span>
                  <span className="muted">{ac.manufacturer}</span>
                  {layout?.kind === 'premium' && <span className="tag premium">Premium heavy</span>}
                </div>
                {layout?.cabin ? <CabinBar cabin={layout.cabin} /> : null}
                <div className="muted">{layout?.cabin ? cabinTotal(layout.cabin) : ac.seats} seats</div>
                {nb ? (
                  <div className="fp-hops">
                    {prevHop ? (
                      <a className="fp-hop" href={prevHop.href} onClick={linkHandler(prevHop.href)} aria-label={`Previous flight ${code} ${prevHop.leg.num}`}>
                        <span className="fp-hop-dir">‹ Before</span>
                        <span className="mono strong">{code} {prevHop.leg.num}</span>
                        <span>{prevHop.leg.from} → {prevHop.leg.to}</span>
                        <span className="muted">
                          {formatYmd(prevHop.date)}
                          <br />
                          Lands <Clock min={show(arrivalLocal(prevHop.leg, db, prevHop.date), db.byCode.get(prevHop.leg.to)!.tz, prevHop.date)} />
                        </span>
                      </a>
                    ) : <span />}
                    {nextHop ? (
                      <a className="fp-hop fp-hop-next" href={nextHop.href} onClick={linkHandler(nextHop.href)} aria-label={`Next flight ${code} ${nextHop.leg.num}`}>
                        <span className="fp-hop-dir">After ›</span>
                        <span className="mono strong">{code} {nextHop.leg.num}</span>
                        <span>{nextHop.leg.from} → {nextHop.leg.to}</span>
                        <span className="muted">
                          {formatYmd(nextHop.date)}
                          <br />
                          Leaves <Clock min={show(nextHop.leg.dep, db.byCode.get(nextHop.leg.from)!.tz, nextHop.date)} />
                        </span>
                      </a>
                    ) : <span />}
                  </div>
                ) : (
                  <p>
                    <span className="warn-badge">{airline.rotations ? 'Rotations out of date' : 'No rotations yet'}</span>
                  </p>
                )}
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
            {season && (
              <div className="fp-season-line">
                <b>{season.name}</b> <span className="muted">{formatMonths(season.months)}</span>
              </div>
            )}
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
            <Upcoming slug={airline.slug} days={upcoming} selected={selKey} onSelect={selectDay} row={(d) => {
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

/** The date a neighbouring flight of the same aircraft departs: the nearest one with its weekday before (dir −1) or after (dir 1) this flight. */
function neighbourDate(db: AirportDb, cur: Leg, d: YMD, other: Leg, otherDay: number, dir: 1 | -1): YMD {
  const utc = (l: Leg, date: YMD, days: number) => days * 1440 + l.dep - offsetOnDate(db.byCode.get(l.from)!.tz, date.y, date.m, date.d);
  const here = utc(cur, d, 0);
  const wd = weekday(d.y, d.m, d.d);
  let delta = dir > 0 ? mod(otherDay - wd, 7) : -mod(wd - otherDay, 7);
  for (let k = 0; k < 3; k++, delta += 7 * dir) {
    const d2 = addDays(d, delta);
    if ((utc(other, d2, delta) - here) * dir > 0) return d2;
  }
  return addDays(d, delta);
}

function Upcoming({ slug, days, row, selected, onSelect }: { slug: string; days: YMD[]; row: (d: YMD) => { dep: number; arr: number; tail: string }; selected: string; onSelect: (d: YMD) => void }) {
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
          <tr key={ymdString(r.d)} className={`click-row${ymdString(r.d) === selected ? ' on' : ''}`} onClick={() => onSelect(r.d)} aria-selected={ymdString(r.d) === selected}>
            <td>{formatYmd(r.d)}</td>
            <td>
              <Clock min={r.dep} />
            </td>
            <td>
              <Clock min={r.arr} />
            </td>
            <td className="mono">{r.tail && <TailLink slug={slug} tail={r.tail} />}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
