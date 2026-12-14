import { Fragment, useState } from 'react';
import { SortTh, sortRows, type SortState, type SortVal } from '../lib/useSort';
import type { AirportDb } from '../lib/airports';
import { aircraftLabel } from '../lib/aircraft';
import { addDays, DAYS, dayShift, formatYmd, mod, nowIn, todayYmd, weekday } from '../lib/time';
import { rotationSignature, tailFor } from '../lib/rotations';
import { aircraftHref } from './AircraftBits';
import { airlineCode, arrivalLocal, convertMinutes, homeZone, operatesOn, routeLegs, type Leg } from '../lib/timetable';
import { formatMonths } from '../lib/schedule';
import type { Airline, Route, RunTime, Service, Supplement } from '../lib/types';
import { linkHandler } from '../router';
import { Clock, displayMinutes, TimeInput, TimeToggle, useTimeMode } from './Time';

function editService(r: Route, si: number, fn: (s: Service) => Service): Route {
  if (si === 0) return { ...r, base: fn(r.base) };
  return { ...r, supplements: r.supplements.map((s, i) => (i === si - 1 ? (fn(s) as Supplement) : s)) };
}

function patchRun(s: Service, i: number, patch: RunTime): Service {
  const times = [...(s.times || [])];
  while (times.length < s.count) times.push(null);
  times[i] = { ...(times[i] || {}), ...patch };
  return { ...s, times };
}

/** With a ⁺¹ on the return, its weekdays are implied by the outbound's: only list them when they differ. */
function sameWeekdays(outDays: number[], ret: number): number[] {
  const shift = Math.floor(ret / 1440);
  return outDays.map((d) => mod(d + shift, 7)).sort();
}

export function daysLabel(days: number[]): string {
  return days.length === 7 ? 'Daily' : days.map((d) => DAYS[d]).join(' ');
}

/** The generated schedule for one route. Editable when onChange is given. */
export function RouteTimetable({ airline, db, route, onChange }: { airline: Airline; db: AirportDb; route: Route; onChange?: (fn: (r: Route) => Route) => void }) {
  const [mode] = useTimeMode();
  const home = homeZone(airline, db);
  const date = todayYmd();
  const rows = routeLegs(airline, db, route);
  const code = airlineCode(airline);
  const tzOf = (c: string) => db.byCode.get(c)?.tz || 'UTC';
  // Columns sort whole round trips (by the outbound) within each group.
  const [sort, setSort] = useState<SortState>(null);
  const fresh = airline.rotations && airline.rotations.signature === rotationSignature(airline) ? airline.rotations : undefined;
  const nextTail = (leg: Leg) => {
    if (!fresh) return undefined;
    const today = nowIn(tzOf(leg.from)).ymd;
    for (let i = 0; i < 60; i++) {
      const d = addDays(today, i);
      if (!operatesOn(leg, d, airline.seasons)) continue;
      const tail = tailFor(fresh, leg.num, weekday(d.y, d.m, d.d));
      return tail ? { tail, date: d } : undefined;
    }
    return undefined;
  };
  if (!rows.length) return null;
  type Trip = (typeof rows)[number];
  const sortVals: Record<string, (t: Trip) => SortVal> = {
    flight: (t) => t.out.num,
    route: (t) => `${t.out.from}${t.out.to}`,
    dep: (t) => displayMinutes(t.out.dep, tzOf(t.out.from), mode, home.tz, date),
    arr: (t) => {
      const a = arrivalLocal(t.out, db, date);
      return mode === 'home' ? convertMinutes(a, tzOf(t.out.to), home.tz, date) : a;
    },
    days: (t) => (7 - t.out.days.length) * 10 + t.out.days[0], // daily first, then by first day
    aircraft: (t) => aircraftLabel(t.out.aircraft),
  };
  const head = (key: string, label: string, className = '') => (
    <SortTh
      key={key}
      label={label}
      className={className}
      dir={sort?.key === key ? sort.dir : 0}
      onClick={() => setSort((s) => ({ key, dir: s?.key === key ? ((-s.dir) as 1 | -1) : 1 }))}
    />
  );

  const services: Service[] = [route.base, ...route.supplements];
  const showGroups = route.supplements.length > 0;

  // Times on a return row count from the outbound's departure day, so a next-morning
  // return reads 06:30⁺¹ and a red-eye lands ⁺¹ (or ⁺² after a night stop).
  const timeCell = (leg: Leg, field: 'dep' | 'ret', si: number, shift: number) => {
    const disp = displayMinutes(leg.dep, tzOf(leg.from), mode, home.tz, date);
    if (!onChange) return <Clock min={disp + shift} />;
    const s = dayShift(disp + shift);
    return (
      <>
      <TimeInput
        className={leg.set ? 'set' : ''}
        aria-label={`${code}${leg.num} departure`}
        value={disp}
        onCommit={(v) => {
          const local = mod(mode === 'home' ? convertMinutes(v, home.tz, tzOf(leg.from), date) : v, 1440);
          onChange((r) => editService(r, si, (s) => patchRun(s, leg.run, { [field]: local })));
        }}
      />
      {s && <sup className="day-shift">{s}</sup>}
      </>
    );
  };

  const legRow = (leg: Leg, si: number, svc: Service, sameDaysAs?: number[], shift = 0) => {
    const arr = arrivalLocal(leg, db, date) + shift;
    const arrDisp = mode === 'home' ? convertMinutes(arr, tzOf(leg.to), home.tz, date) : arr;
    const href = `/${airline.slug}/flight/${leg.num}`;
    const sameDays = sameDaysAs && sameDaysAs.join() === leg.days.join();
    return (
      <tr key={leg.num} className={leg.dir}>
        <td className="flt">
          <a href={href} onClick={linkHandler(href)}>
            {code} {leg.num}
          </a>
        </td>
        <td className="rt">
          {leg.from} <span className="arrow">→</span> {leg.to}
        </td>
        <td className="t">{timeCell(leg, leg.dir === 'out' ? 'dep' : 'ret', si, shift)}</td>
        <td className="t">
          <Clock min={arrDisp} />
        </td>
        <td className="days">
          {onChange && leg.dir === 'out' && svc.per === 'week' ? (
            <select
              aria-label={`${code}${leg.num} day`}
              value={leg.days[0]}
              onChange={(e) => onChange((r) => editService(r, si, (s) => patchRun(s, leg.run, { day: Number(e.target.value) })))}
            >
              {DAYS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
          ) : sameDays ? (
            ''
          ) : (
            daysLabel(leg.days)
          )}
        </td>
        {!onChange && (
          <td className="acft">
            {(() => {
              // Links to the jet flying it next (it can differ day to day).
              const nx = nextTail(leg);
              const label = aircraftLabel(leg.aircraft) || '—';
              if (!nx) return label;
              const href = aircraftHref(airline.slug, nx.tail);
              return (
                <a href={href} onClick={linkHandler(href)} title={`${nx.tail} on ${formatYmd(nx.date)}`}>
                  {label}
                </a>
              );
            })()}
          </td>
        )}
      </tr>
    );
  };

  const cols = onChange ? 5 : 6;
  return (
    <div className="timetable">
      <div className="tt-tools">
        <TimeToggle homeLabel={home.label} />
      </div>
      <table className="tt">
        <thead>
          <tr>
            {head('flight', 'Flight')}
            {head('route', 'Route')}
            {head('dep', 'Dep')}
            {head('arr', 'Arr')}
            {head('days', 'Days')}
            {!onChange && head('aircraft', 'Aircraft', 'acft')}
          </tr>
        </thead>
        {services.map((svc, si) => {
          const group = rows.filter((x) => x.plan.svc === si);
          const list = sort ? sortRows(group, sortVals[sort.key], sort.dir) : group;
          const season = si ? airline.seasons.find((s) => s.id === (svc as Supplement).seasonId) : undefined;
          const edited = !!svc.times?.some((t) => t && Object.keys(t).length);
          return (
            <Fragment key={si}>
              {(showGroups || (onChange && edited)) && (
                <tbody>
                  <tr className="tt-group">
                    <td colSpan={cols}>
                      {si === 0 ? (
                        'Year-round'
                      ) : (
                        <>
                          {season?.name || 'Season'} <span className="tt-months">{formatMonths(season?.months || [])}</span>
                        </>
                      )}
                      {onChange && edited && (
                        <button type="button" className="link" onClick={() => onChange((r) => editService(r, si, ({ times: _t, ...s }) => s))}>
                          Reset
                        </button>
                      )}
                    </td>
                  </tr>
                </tbody>
              )}
              {list.map(({ out, ret, plan }) => (
                <tbody key={out.num} className="trip">
                  {legRow(out, si, svc)}
                  {legRow(ret, si, svc, sameWeekdays(out.days, plan.ret), Math.floor(plan.ret / 1440) * 1440)}
                </tbody>
              ))}
            </Fragment>
          );
        })}
      </table>
    </div>
  );
}
