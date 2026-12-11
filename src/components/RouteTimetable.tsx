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

  const legRow = (leg: Leg, si: number, svc: Service) => {
    const arr = arrivalLocal(leg, db, date);
    const arrDisp = mode === 'home' ? convertMinutes(arr, tzOf(leg.to), home.tz, date) : arr;
    return (
      <tr key={leg.num} className={leg.dir === 'ret' ? 'ret' : 'out'}>
        <td className="mono">
          <a href={`/${airline.slug}/flight/${leg.num}`} onClick={linkHandler(`/${airline.slug}/flight/${leg.num}`)}>
            {code}
            {leg.num}
          </a>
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
          ) : (
            daysLabel(leg.days)
          )}
        </td>
        <td className="mono">{leg.from}</td>
        <td>{timeCell(leg, leg.dir === 'out' ? 'dep' : 'ret', si)}</td>
        <td className="mono">{leg.to}</td>
        <td>
          <Clock min={arrDisp} />
        </td>
        {!onChange && <td>{aircraftLabel(leg.aircraft) || '—'}</td>}
      </tr>
    );
  };

  return (
    <div className="timetable">
      <div className="tt-tools">
        <TimeToggle homeLabel={home.label} />
      </div>
      <table className="tt">
        <tbody>
          {services.map((svc, si) => {
            const list = rows.filter((x) => x.plan.svc === si);
            const season = si ? airline.seasons.find((s) => s.id === (svc as Supplement).seasonId) : undefined;
            const edited = !!svc.times?.some((t) => t && Object.keys(t).length);
            return (
              <Fragment key={si}>
                {(showGroups || (onChange && edited)) && (
                  <tr className="tt-group">
                    <td colSpan={onChange ? 6 : 7}>
                      {si === 0 ? 'Year-round' : `${season?.name || 'Season'} · ${formatMonths(season?.months || [])}`}
                      {onChange && edited && (
                        <button type="button" className="link" onClick={() => onChange((r) => editService(r, si, ({ times: _t, ...s }) => s))}>
                          Reset
                        </button>
                      )}
                    </td>
                  </tr>
                )}
                {list.map(({ out, ret }) => (
                  <Fragment key={out.num}>
                    {legRow(out, si, svc)}
                    {legRow(ret, si, svc)}
                  </Fragment>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
