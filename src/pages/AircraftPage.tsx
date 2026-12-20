import { useMemo } from 'react';
import type { AirportDb } from '../lib/airports';
import { aircraftById, aircraftLabel } from '../lib/aircraft';
import { cabinTotal } from '../lib/cabins';
import { addDays, DAYS, hhmm, mod, nowIn, offsetOnDate, parseYmd, weekday, ymdString, type YMD } from '../lib/time';
import { airlineCode, arrivalLocal, homeZone, operatesOn } from '../lib/timetable';
import { aircraftByTail, planFor, plansStale, savedPlan, rotationWeek, weekInstances } from '../lib/rotations';
import type { Airline } from '../lib/types';
import { linkHandler, useSearch } from '../router';
import { useSort } from '../lib/useSort';
import { Clock, displayMinutes, TimeToggle, useTimeMode } from '../components/Time';
import { RouteMap } from '../components/RouteMap';
import { CabinBar } from '../components/AircraftBits';

const WEEK = 7 * 1440;
type Inst = ReturnType<typeof weekInstances>[number];

/** The next date (from today, at the flight's origin) on its weekday that the flight operates (seasonal ones may be months away). */
function nextOn(airline: Airline, db: AirportDb, inst: Inst): YMD {
  const today = nowIn(db.byCode.get(inst.leg.from)!.tz).ymd;
  const first = addDays(today, mod(inst.day - weekday(today.y, today.m, today.d), 7));
  for (let w = 0; w < 54; w++) {
    const d = addDays(first, 7 * w);
    if (operatesOn(inst.leg, d, airline.seasons)) return d;
  }
  return first;
}

export function AircraftPage({ airline, db, tail }: { airline: Airline; db: AirportDb; tail: string }) {
  const [mode] = useTimeMode();
  const home = homeZone(airline, db);
  // ?date= shows the plan for that date's season (registrations are linked with the day they fly).
  const asked = parseYmd(new URLSearchParams(useSearch()).get('date') || '');
  const stale = plansStale(airline);
  const month = asked?.m ?? airline.rotations?.month ?? 1;
  const snap = (!stale && planFor(airline, db, month)) || savedPlan(airline, db);
  const ac = aircraftByTail(snap, tail);
  const seasons = airline.seasons.filter((s) => s.months.includes(snap?.month ?? month));

  const data = useMemo(() => {
    if (!snap || !ac) return null;
    const monday = rotationWeek(snap.month);
    const all = new Map(weekInstances(airline, db, monday).map((i) => [i.id, i]));
    const legs = ac.legs.map((id) => all.get(id)).filter((x): x is Inst => !!x);
    const prev = ac.prev ? all.get(ac.prev) : undefined;
    const mid = addDays(monday, 3);
    const off = offsetOnDate(home.tz, mid.y, mid.m, mid.d);
    const routes = [...new Map(legs.map((i) => [i.leg.route.id, i.leg.route])).values()];
    return { monday, legs, prev, off, routes };
  }, [snap, ac]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ac || !data)
    return (
      <div className="page">
        <h2 className="mono">{tail}</h2>
        <p className="muted">
          {snap ? 'Not in current rotations' : 'No rotations yet'}{' '}
          <a href={`/${airline.slug}/rotations`} onClick={linkHandler(`/${airline.slug}/rotations`)}>
            Rotations
          </a>
        </p>
      </div>
    );

  const type = aircraftById(ac.type);
  const layout = airline.cabins?.[ac.type]?.[ac.cabin === 'premium' ? 'premium' : 'regular'];
  const seats = layout && cabinTotal(layout) > 0 ? cabinTotal(layout) : type?.seats || 0;
  const bars = [...(data.prev ? [{ inst: data.prev, wrap: true }] : []), ...data.legs.map((inst) => ({ inst, wrap: false }))];
  const code = airlineCode(airline);

  return (
    <div className="flight-page aircraft-page">
      <div className="flight-head">
        <div className="fh-top">
          <span className="flight-no mono">{ac.tail}</span>
          <span className="fh-sub">
            {aircraftLabel(ac.type)} {type && <span className="fh-maker">{type.manufacturer}</span>}
          </span>
          <span className="spacer" />
          <TimeToggle homeLabel={home.label} dark />
        </div>
      </div>
      <div className="flight-body">
        <div className="flight-info">
          {stale && <span className="warn-badge">Rotations out of date</span>}
          <section className="fp-section">
            <div className="fp-label">Cabin {ac.cabin === 'premium' && <span className="tag premium">Premium heavy</span>}</div>
            {layout && cabinTotal(layout) > 0 ? <CabinBar cabin={layout} /> : null}
            <div className="muted">{seats} seats</div>
          </section>

          <section className="fp-section">
            <div className="fp-label">
              Week{' '}
              {seasons.map((s) => (
                <span key={s.id} className="tag mini">
                  {s.name}
                </span>
              ))}
            </div>
            <div className="ac-week" aria-label="Week at a glance">
              <div className="ac-days">
                {DAYS.map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </div>
              <div className="ac-track">
                {bars.map(({ inst, wrap }) => {
                  const start = mod(inst.dep + data.off, WEEK);
                  const s0 = wrap ? start - WEEK : start;
                  const a = Math.max(s0, 0);
                  const b = Math.min(s0 + inst.leg.block, WEEK);
                  if (b <= a) return null;
                  const href = `/${airline.slug}/flight/${inst.leg.num}?date=${ymdString(nextOn(airline, db, inst))}`;
                  const title = `${code}${inst.leg.num} ${inst.leg.from}→${inst.leg.to} ${DAYS[Math.floor(start / 1440)]} ${hhmm(start)}`;
                  return <a key={`${inst.id}-${wrap}`} href={href} onClick={linkHandler(href)} title={title} aria-label={title} style={{ left: `${(a / WEEK) * 100}%`, width: `${((b - a) / WEEK) * 100}%` }} />;
                })}
              </div>
            </div>
          </section>

          <section className="fp-section">
            <div className="fp-label">Schedule</div>
            <TailLegs airline={airline} db={db} legs={data.legs} monday={data.monday} mode={mode} />
          </section>
        </div>
        <RouteMap
          db={db}
          routes={data.routes.map((route) => ({ route, services: [route.base] }))}
          hubs={airline.hubs}
          color={airline.color}
          units={airline.units}
          fitKey={ac.tail}
          className="map-flight"
        />
      </div>
    </div>
  );
}

/** One aircraft's flights over the week. */
export function TailLegs({ airline, db, legs, monday, mode }: { airline: Airline; db: AirportDb; legs: Inst[]; monday: YMD; mode: ReturnType<typeof useTimeMode>[0] }) {
  const home = homeZone(airline, db);
  const code = airlineCode(airline);
  const local = (i: Inst, min: number, tz: string) => displayMinutes(min, tz, mode, home.tz, addDays(monday, i.day));
  const lSort = useSort(legs, {
    day: (i) => i.dep,
    flight: (i) => i.leg.num,
    route: (i) => `${i.leg.from}${i.leg.to}`,
    dep: (i) => local(i, i.leg.dep, db.byCode.get(i.leg.from)!.tz),
    arr: (i) => local(i, arrivalLocal(i.leg, db, addDays(monday, i.day)), db.byCode.get(i.leg.to)!.tz),
    block: (i) => i.leg.block,
  });
  return (
    <div className="scroll-x tail-legs">
      <table className="list">
        <thead>
          <tr>
            {lSort.th('day', 'Day')}
            {lSort.th('flight', 'Flight')}
            {lSort.th('route', 'Route')}
            {lSort.th('dep', 'Dep')}
            {lSort.th('arr', 'Arr')}
            {lSort.th('block', 'Block', 'num')}
          </tr>
        </thead>
        <tbody>
          {lSort.sorted.map((i) => {
            const date = addDays(monday, i.day);
            const a = db.byCode.get(i.leg.from)!;
            const b = db.byCode.get(i.leg.to)!;
            const href = `/${airline.slug}/flight/${i.leg.num}?date=${ymdString(nextOn(airline, db, i))}`;
            return (
              <tr key={i.id}>
                <td>{DAYS[i.day]}</td>
                <td className="mono">
                  <a href={href} onClick={linkHandler(href)}>
                    {code} {i.leg.num}
                  </a>
                </td>
                <td className="mono">
                  {i.leg.from} → {i.leg.to}
                </td>
                <td>
                  <Clock min={displayMinutes(i.leg.dep, a.tz, mode, home.tz, date)} />
                </td>
                <td>
                  <Clock min={displayMinutes(arrivalLocal(i.leg, db, date), b.tz, mode, home.tz, date)} />
                </td>
                <td className="num">{hhmm(i.leg.block)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
