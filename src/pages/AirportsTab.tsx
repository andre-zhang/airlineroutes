import { useMemo, useState } from 'react';
import type { AirportDb } from '../lib/airports';
import { aircraftLabel } from '../lib/aircraft';
import { aircraftMix, weeklyFlights } from '../lib/schedule';
import type { Airline, AirportName, Route } from '../lib/types';
import type { Update } from './AirlinePage';
import { linkHandler, navigate } from '../router';
import { AirportLink } from '../components/AirportLink';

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
  return (
    <div className="page airports-page">
      <div className="table-head">
        <input className="filter" placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter airports" />
      </div>
      <div className="scroll-x">
        <table className="list airports">
          <thead>
            <tr>
              <th>Code</th>
              <th>Name</th>
              <th className="m-hide">City</th>
              <th className="m-hide">Country</th>
              <th className="num m-hide">Routes</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => {
              const to = `/${airline.slug}/airports/${a.iata}`;
              return (
                <tr key={a.iata} className="click-row" onClick={() => navigate(to)}>
                  <td className="mono">
                    <a href={to} onClick={(e) => { e.stopPropagation(); linkHandler(to)(e); }}>
                      {a.iata}
                    </a>
                  </td>
                  <td>
                    {a.name}
                    <div className="muted m-only">{a.city}</div>
                  </td>
                  <td className="m-hide">{a.city}</td>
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
  const setName = (k: keyof AirportName, v: string) =>
    update((x) => {
      const next = { ...(x.airportNames?.[code] || {}), [k]: v.trim() ? v : undefined };
      const all = { ...(x.airportNames || {}) };
      if (next.name || next.city) all[code] = next;
      else delete all[code];
      // An empty map, not undefined: the server keeps fields a save leaves out.
      return { ...x, airportNames: all };
    });
  const base = `/${airline.slug}`;
  const sorted = [...routes].sort((x, y) => {
    const ox = x.from === code ? x.to : x.from;
    const oy = y.from === code ? y.to : y.from;
    return ox.localeCompare(oy);
  });

  return (
    <div className="page airport-page">
      <p>
        <a href={`${base}/airports`} onClick={linkHandler(`${base}/airports`)}>
          ← Airports
        </a>
      </p>
      <h1>
        <span className="mono">{code}</span> {a.name}
      </h1>
      <div className="airport-fields">
        <label>
          Name
          <input value={own.name ?? ''} placeholder={orig.name} onChange={(e) => setName('name', e.target.value)} aria-label="Airport name" />
        </label>
        <label>
          City
          <input value={own.city ?? ''} placeholder={orig.city} onChange={(e) => setName('city', e.target.value)} aria-label="City" />
        </label>
        <div className="muted">{a.countryName}</div>
        <a href={`${base}/board/${code}`} onClick={linkHandler(`${base}/board/${code}`)}>
          Departures board
        </a>
      </div>

      <h2>Routes ({routes.length})</h2>
      {routes.length === 0 ? (
        <p className="muted">None</p>
      ) : (
        <div className="scroll-x">
          <table className="list">
            <thead>
              <tr>
                <th>Route</th>
                <th>To / from</th>
                <th className="num m-hide">Flights/wk</th>
                <th className="m-hide">Aircraft</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => {
                const other = r.from === code ? r.to : r.from;
                const o = db.byCode.get(other);
                const edit = `${base}?route=${r.id}`;
                return (
                  <tr key={r.id} className="click-row" onClick={() => navigate(edit)}>
                    <td className="mono">
                      <a href={edit} onClick={(e) => { e.stopPropagation(); linkHandler(edit)(e); }}>
                        {r.from} ⇄ {r.to}
                      </a>
                    </td>
                    <td>
                      <AirportLink slug={airline.slug} code={other}>
                        {o?.city || o?.name || other}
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
