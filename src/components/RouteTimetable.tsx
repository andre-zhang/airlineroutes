import { Fragment } from 'react';
import type { AirportDb } from '../lib/airports';
import { aircraftLabel } from '../lib/aircraft';
import { DAYS, mod, todayYmd } from '../lib/time';
import { airlineCode, arrivalLocal, convertMinutes, homeZone, timetable, type Leg } from '../lib/timetable';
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

export function daysLabel(days: number[]): string {
  return days.length === 7 ? 'Daily' : days.map((d) => DAYS[d]).join(' ');
}

/** The generated schedule for one route. Editable when onChange is given. */
export function RouteTimetable({ airline, db, route, onChange }: { airline: Airline; db: AirportDb; route: Route; onChange?: (fn: (r: Route) => Route) => void }) {
  const [mode] = useTimeMode();
  const home = homeZone(airline, db);
  const date = todayYmd();
  const rows = timetable(airline, db).byRoute.get(route.id) || [];
  const code = airlineCode(airline);
  const tzOf = (c: string) => db.byCode.get(c)?.tz || 'UTC';
  if (!rows.length) return null;

  const services: Service[] = [route.base, ...route.supplements];
  const showGroups = route.supplements.length > 0;

  const timeCell = (leg: Leg, field: 'dep' | 'ret', si: number) => {
    const disp = displayMinutes(leg.dep, tzOf(leg.from), mode, home.tz, date);
    if (!onChange) return <Clock min={disp} />;
    return (
      <TimeInput
        className={leg.set ? 'set' : ''}
        aria-label={`${code}${leg.num} departure`}
        value={disp}
        onCommit={(v) => {
          const local = mod(mode === 'home' ? convertMinutes(v, home.tz, tzOf(leg.from), date) : v, 1440);
          onChange((r) => editService(r, si, (s) => patchRun(s, leg.run, { [field]: local })));
        }}
      />
    );
  };

  const legRow = (leg: Leg, si: number, svc: Service, sameDaysAs?: number[]) => {
    const arr = arrivalLocal(leg, db, date);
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
        <td className="t">{timeCell(leg, leg.dir === 'out' ? 'dep' : 'ret', si)}</td>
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
        {!onChange && <td className="ac">{aircraftLabel(leg.aircraft) || '—'}</td>}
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
            <th>Flight</th>
            <th>Route</th>
            <th>Dep</th>
            <th>Arr</th>
            <th>Days</th>
            {!onChange && <th>Aircraft</th>}
          </tr>
        </thead>
        {services.map((svc, si) => {
          const list = rows.filter((x) => x.plan.svc === si);
          const season = si ? airline.seasons.find((s) => s.id === (svc as Supplement).seasonId) : undefined;
          const edited = !!svc.times?.some((t) => t && Object.keys(t).length);
          return (
            <Fragment key={si}>
              {(showGroups || (onChange && edited)) && (
                <tbody>
                  <tr className="tt-group">
                    <td colSpan={cols}>
                      {si === 0 ? 'Year-round' : `${season?.name || 'Season'} · ${formatMonths(season?.months || [])}`}
                      {onChange && edited && (
                        <button type="button" className="link" onClick={() => onChange((r) => editService(r, si, ({ times: _t, ...s }) => s))}>
                          Reset
                        </button>
                      )}
                    </td>
                  </tr>
                </tbody>
              )}
              {list.map(({ out, ret }) => (
                <tbody key={out.num} className="trip">
                  {legRow(out, si, svc)}
                  {legRow(ret, si, svc, out.days)}
                </tbody>
              ))}
            </Fragment>
          );
        })}
      </table>
    </div>
  );
}
