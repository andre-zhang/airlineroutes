import { useMemo, useState } from 'react';
import type { AirportDb } from '../lib/airports';
import { aircraftLabel } from '../lib/aircraft';
import { aircraftMix, weeklyFlights, weeklySeats } from '../lib/schedule';
import { distanceKm, formatDistance } from '../lib/geo';
import type { Airline, Route } from '../lib/types';
import type { Update } from './AirlinePage';
import { backHandler, linkHandler, navigate } from '../router';
import { Board } from './Board';
import { AirportLink } from '../components/AirportLink';
import { useSort } from '../lib/useSort';

export function AirportsTab({ airline, db, update, code }: { airline: Airline; db: AirportDb; update: Update; code?: string }) {
  const served = useMemo(() => {
    const m = new Map<string, Route[]>();
    for (const r of airline.routes) for (const c of [r.from, r.to]) m.set(c, [...(m.get(c) || []), r]);
    return m;
  }, [airline.routes]);
  if (code && db.byCode.has(code.toUpperCase())) return <AirportPage airline={airline} db={db} update={update} code={code.toUpperCase()} routes={served.get(code.toUpperCase()) || []} />;
  return <AirportList airline={airline} db={db} served={served} />;
}

function AirportList({ airline, db, served }: { airline: Airline; db: AirportDb; served: Map<string, Route[]> }) {
  const [q, setQ] = useState('');
  const rows = [...served.keys()]
    .map((c) => db.byCode.get(c))
    .filter((a) => !!a)
    .map((a) => a!)
    .filter((a) => {
      const t = q.trim().toLowerCase();
      return !t || `${a.iata} ${a.name} ${a.city} ${a.countryName}`.toLowerCase().includes(t);
    })
    .sort((a, b) => (served.get(b.iata)!.length - served.get(a.iata)!.length) || a.iata.localeCompare(b.iata));
  const apSort = useSort(rows, {
    code: (a) => a.iata,
    display: (a) => a.city || a.name,
    airport: (a) => a.name,
    country: (a) => a.countryName,
    routes: (a) => served.get(a.iata)!.length,
  });
  return (
    <div className="page airports-page">
      <div className="table-head">
        <input className="filter" placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter airports" />
      </div>
      <div className="scroll-x">
        <table className="list airports">
          <thead>
            <tr>
              {apSort.th('code', 'Code')}
              {apSort.th('display', 'Display name')}
              {apSort.th('airport', 'Airport', 'm-hide')}
              {apSort.th('country', 'Country', 'm-hide')}
              {apSort.th('routes', 'Routes', 'num m-hide')}
            </tr>
          </thead>
          <tbody>
            {apSort.sorted.map((a) => {
              const to = `/${airline.slug}/airports/${a.iata}`;
              return (
                <tr key={a.iata} className="click-row" onClick={() => navigate(to)}>
                  <td className="mono">
                    <a href={to} onClick={(e) => { e.stopPropagation(); linkHandler(to)(e); }}>
                      {a.iata}
                    </a>
                  </td>
                  <td>
                    {a.city || a.name}
                    <div className="muted m-only">{a.name}</div>
                  </td>
                  <td className="m-hide">{a.name}</td>
                  <td className="m-hide">{a.countryName}</td>
                  <td className="num m-hide">{served.get(a.iata)!.length}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AirportPage({ airline, db, update, code, routes }: { airline: Airline; db: AirportDb; update: Update; code: string; routes: Route[] }) {
  const a = db.byCode.get(code)!;
  const orig = (db.original || db).byCode.get(code)!;
  const own = airline.airportNames?.[code] || {};
  const setName = (v: string) =>
    update((x) => {
      const all = { ...(x.airportNames || {}) };
      if (v.trim()) all[code] = { city: v };
      else delete all[code];
      // An empty map, not undefined: the server keeps fields a save leaves out.
      return { ...x, airportNames: all };
    });
  const base = `/${airline.slug}`;
  const [renaming, setRenaming] = useState(false);
  const sorted = [...routes].sort((x, y) => {
    const ox = x.from === code ? x.to : x.from;
    const oy = y.from === code ? y.to : y.from;
    return ox.localeCompare(oy);
  });
  const other = (r: Route) => (r.from === code ? r.to : r.from);
  const rSort = useSort(sorted, {
    route: (r) => `${r.from}${r.to}`,
    other: (r) => db.byCode.get(other(r))?.city || other(r),
    weekly: (r) => weeklyFlights(r.base),
    aircraft: (r) => aircraftMix(r.base).map((m) => aircraftLabel(m.id)).join(', '),
  });

  return (
    <div className="page airport-page">
      <p>
        <a href={`${base}/airports`} onClick={backHandler(`${base}/airports`)}>
          ← Back
        </a>
      </p>
      <div className="airport-head">
        <h1>
          <span className="mono">{code}</span> {a.city}
        </h1>
        <button type="button" className="small" aria-expanded={renaming} onClick={() => setRenaming(!renaming)}>
          {renaming ? 'Done' : 'Rename'}
        </button>
      </div>
      <div className="muted">
        {a.name}
        <br />
        {a.countryName}
      </div>
      {renaming && (
        <div className="airport-fields">
          <label>
            Display name
            <input
              autoFocus
              value={own.city ?? ''}
              placeholder={orig.city}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && setRenaming(false)}
              aria-label="Display name"
            />
          </label>
        </div>
      )}

      {routes.length > 0 && <AirportStats airline={airline} db={db} code={code} routes={routes} />}

      {routes.length > 0 && <Board airline={airline} db={db} code={code} />}

      <h2>Routes ({routes.length})</h2>
      {routes.length === 0 ? (
        <p className="muted">None</p>
      ) : (
        <div className="scroll-x">
          <table className="list">
            <thead>
              <tr>
                {rSort.th('route', 'Route')}
                {rSort.th('other', 'To / from')}
                {rSort.th('weekly', 'Flights/wk', 'num m-hide')}
                {rSort.th('aircraft', 'Aircraft', 'm-hide')}
              </tr>
            </thead>
            <tbody>
              {rSort.sorted.map((r) => {
                const o = db.byCode.get(other(r));
                const edit = `${base}?route=${r.id}`;
                return (
                  <tr key={r.id} className="click-row" onClick={() => navigate(edit)}>
                    <td className="mono">
                      <a href={edit} onClick={(e) => { e.stopPropagation(); linkHandler(edit)(e); }}>
                        {r.from} ⇄ {r.to}
                      </a>
                    </td>
                    <td>
                      <AirportLink slug={airline.slug} code={other(r)}>
                        {o?.city || o?.name || other(r)}
                      </AirportLink>
                    </td>
                    <td className="num m-hide">{weeklyFlights(r.base)}</td>
                    <td className="m-hide">{aircraftMix(r.base).map((m) => aircraftLabel(m.id)).join(', ') || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Departures from this airport: averages over the year (seasonal flights count for their months), plus the busiest season. */
function AirportStats({ airline, db, code, routes }: { airline: Airline; db: AirportDb; code: string; routes: Route[] }) {
  const st = useMemo(() => {
    const here = db.byCode.get(code)!;
    const months = Array.from({ length: 12 }, () => ({ flights: 0, seats: 0 }));
    const perRoute = new Map<string, number>();
    const types = new Set<string>();
    const countries = new Set<string>();
    let longest = { km: 0, to: '' };
    for (const r of routes) {
      const to = r.from === code ? r.to : r.from;
      const o = db.byCode.get(to);
      if (o) {
        countries.add(o.country);
        const km = distanceKm(here.lat, here.lon, o.lat, o.lon);
        if (km > longest.km) longest = { km, to };
      }
      for (let m = 1; m <= 12; m++) {
        // Every route is a round trip: its flights each way leave here once.
        const on = [r.base, ...r.supplements.filter((s) => airline.seasons.find((x) => x.id === s.seasonId)?.months.includes(m))];
        for (const s of on) {
          months[m - 1].flights += weeklyFlights(s);
          months[m - 1].seats += weeklySeats(s, airline, r);
          for (const id of s.runs) if (id) types.add(id);
        }
      }
      perRoute.set(to, (perRoute.get(to) || 0) + weeklyFlights(r.base));
    }
    const avg = (k: 'flights' | 'seats') => months.reduce((n, x) => n + x[k], 0) / 12 / 7;
    const peakM = months.reduce((b, x, i) => (x.flights > months[b].flights ? i : b), 0);
    const busiest = [...perRoute.entries()].sort((a, b) => b[1] - a[1])[0];
    return { deps: avg('flights'), seats: avg('seats'), peak: months[peakM].flights / 7, peakSeason: airline.seasons.find((s) => s.months.includes(peakM + 1)), countries: countries.size, types: types.size, longest, busiest };
  }, [airline, db, code, routes]);
  const round = (n: number) => Math.round(n).toLocaleString();
  const city = (c: string) => db.byCode.get(c)?.city || c;
  return (
    <div className="ap-stats">
      <div>
        <b>{routes.length}</b>
        <span>Routes</span>
      </div>
      <div>
        <b>{round(st.deps)}</b>
        <span>Departures a day</span>
        {Math.round(st.peak) > Math.round(st.deps) && (
          <small>
            {round(st.peak)} in {st.peakSeason?.name || 'peak'}
          </small>
        )}
      </div>
      <div>
        <b>{round(st.seats)}</b>
        <span>Seats a day</span>
      </div>
      <div>
        <b>{st.countries}</b>
        <span>Countries</span>
      </div>
      <div>
        <b>{st.types}</b>
        <span>Aircraft types</span>
      </div>
      {st.busiest && (
        <div>
          <b className="mono">{st.busiest[0]}</b>
          <span>Busiest route</span>
          <small>
            {city(st.busiest[0])}, {Math.round(st.busiest[1] / 7) >= 1 ? `${Math.round(st.busiest[1] / 7)}/day` : `${st.busiest[1]}/wk`}
          </small>
        </div>
      )}
      {st.longest.to && (
        <div>
          <b className="mono">{st.longest.to}</b>
          <span>Longest route</span>
          <small>
            {city(st.longest.to)}, {formatDistance(st.longest.km, airline.units)}
          </small>
        </div>
      )}
    </div>
  );
}
