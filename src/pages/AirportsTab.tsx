import { useEffect, useMemo, useState } from 'react';
import type { AirportDb } from '../lib/airports';
import { aircraftLabel } from '../lib/aircraft';
import { aircraftMix, weeklyFlights, weeklySeats } from '../lib/schedule';
import type { Airline, Route } from '../lib/types';
import type { Update } from './AirlinePage';
import { backHandler, linkHandler, navigate } from '../router';
import { Board } from './Board';
import { AirportLink } from '../components/AirportLink';
import { useSort } from '../lib/useSort';
import { PickList, SortField, type SortOption } from '../components/RouteFilters';
import { useMobile } from '../components/useMobile';
import { usePageMemory } from '../components/pageMemory';
import { metro, metroOf, metroRoutes, servedMetros, type Metro } from '../lib/metros';

export function AirportsTab({ airline, db, update, code }: { airline: Airline; db: AirportDb; update: Update; code?: string }) {
  const served = useMemo(() => {
    const m = new Map<string, Route[]>();
    for (const r of airline.routes) for (const c of [r.from, r.to]) m.set(c, [...(m.get(c) || []), r]);
    return m;
  }, [airline.routes]);
  const up = code?.toUpperCase() || '';
  const m = useMemo(() => (up ? metro(up, db) : null), [up, db]);
  const mRoutes = useMemo(() => (m ? metroRoutes(m, served) : []), [m, served]);
  if (up && db.byCode.has(up)) return <AirportPage airline={airline} db={db} update={update} code={up} routes={served.get(up) || []} />;
  if (m) return <AirportPage airline={airline} db={db} update={update} code={up} metro={m} served={served} routes={mRoutes} />;
  return <AirportList airline={airline} db={db} served={served} />;
}

type Show = 'all' | 'cities' | 'airports';
type ApFilters = { show: Show; countries: string[] };
const NO_FILTERS: ApFilters = { show: 'all', countries: [] };
const SORTS: SortOption<string>[] = [
  { key: 'display', label: 'Name', dir: 1, dirs: ['A–Z', 'Z–A'] },
  { key: 'code', label: 'Code', dir: 1, dirs: ['A–Z', 'Z–A'] },
  { key: 'country', label: 'Country', dir: 1, dirs: ['A–Z', 'Z–A'] },
  { key: 'routes', label: 'Routes', dir: -1, dirs: ['Fewest first', 'Most first'] },
  { key: 'seats', label: 'Seats a day', dir: -1, dirs: ['Fewest first', 'Most first'] },
];

/** Seats leaving these airports a day, averaged over the year (as on the airport page). */
function seatsADay(airline: Airline, here: Set<string>, routes: Route[]): number {
  let weekly = 0; // summed over 12 months
  for (const r of routes) {
    const legs = here.has(r.from) && here.has(r.to) ? 2 : 1; // a route within a metro leaves it both ways
    weekly += legs * 12 * weeklySeats(r.base, airline, r);
    for (const sup of r.supplements) {
      const months = airline.seasons.find((x) => x.id === sup.seasonId)?.months.length || 0;
      if (months) weekly += legs * months * weeklySeats(sup, airline, r);
    }
  }
  return Math.round(weekly / 12 / 7);
}

function AirportList({ airline, db, served }: { airline: Airline; db: AirportDb; served: Map<string, Route[]> }) {
  const mem = usePageMemory<{ q: string; f: ApFilters; sort: { key: string; dir: 1 | -1 } | null }>('airports');
  const [q, setQ] = useState(mem.restored?.q ?? '');
  const [f, setF] = useState<ApFilters>({ ...NO_FILTERS, ...(mem.restored?.f || {}) });
  const [open, setOpen] = useState(false);
  const mobile = useMobile();
  const nFilters = (f.show !== 'all' ? 1 : 0) + f.countries.length;
  type Row = { iata: string; city: string; name: string; country: string; countryName: string; keywords: string; n: number; seats: number; metro?: boolean };
  const all = useMemo<Row[]>(() => {
    const aps = [...served.keys()]
      .map((c) => db.byCode.get(c))
      .filter((a) => !!a)
      .map((a) => ({
        iata: a!.iata,
        city: a!.city,
        name: a!.name,
        country: a!.country,
        countryName: a!.countryName,
        keywords: a!.keywords,
        n: served.get(a!.iata)!.length,
        seats: seatsADay(airline, new Set([a!.iata]), served.get(a!.iata)!),
      }));
    const metros = servedMetros(db, served).map(({ metro: m, routes }) => ({
      iata: m.code,
      city: m.city,
      name: m.airports.filter((c) => served.has(c)).join(', '),
      country: m.country,
      countryName: m.countryName,
      keywords: '',
      n: routes.length,
      seats: seatsADay(airline, new Set(m.airports), routes),
      metro: true,
    }));
    return [...metros, ...aps];
  }, [db, served, airline]);
  const t = q.trim().toLowerCase();
  const countries = useMemo(() => {
    const m = new Map(all.map((a) => [a.country, a.countryName]));
    return [...m.entries()].sort((x, y) => x[1].localeCompare(y[1]));
  }, [all]);
  const countryName = new Map(countries);
  const rows = all
    .filter((a) => f.show === 'all' || (f.show === 'cities') === !!a.metro)
    .filter((a) => !f.countries.length || f.countries.includes(a.country))
    .filter((a) => !t || `${a.iata} ${a.name} ${a.city} ${a.countryName}`.toLowerCase().includes(t))
    .sort((a, b) => b.n - a.n || a.iata.localeCompare(b.iata));
  const apSort = useSort(rows, {
    code: (a) => a.iata,
    display: (a) => a.city || a.name,
    airport: (a) => a.name,
    country: (a) => a.countryName,
    routes: (a) => a.n,
    seats: (a) => a.seats,
  }, mem.restored?.sort ?? null);
  useEffect(() => mem.remember({ q, f, sort: apSort.sort }), [q, f, apSort.sort]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="page airports-page">
      <div className="table-head">
        <input className="filter" placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter airports" />
        <span className="filters-anchor">
          <button type="button" className={nFilters ? 'primary' : ''} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            Filters{nFilters ? <> <span className="count-badge">{nFilters}</span></> : null}
          </button>
          {open && (
            <>
              <div className="m-scrim pop-scrim" onClick={() => setOpen(false)} />
              <aside className={`filters ${mobile ? 'sheet' : 'pop'}`} aria-label="Filters">
                <div className="sheet-head">
                  <b>Filters</b>
                  <button type="button" className="primary" onClick={() => setOpen(false)}>
                    Done
                  </button>
                </div>
                {mobile && <SortField sort={apSort.sort ?? { key: 'routes', dir: -1 }} onChange={apSort.setSort} choices={SORTS} />}
                <fieldset>
                  <legend>Show</legend>
                  <span className="seg" role="group" aria-label="Show">
                    {(['all', 'cities', 'airports'] as const).map((v) => (
                      <button key={v} type="button" className={f.show === v ? 'on' : ''} aria-pressed={f.show === v} onClick={() => setF({ ...f, show: v })}>
                        {v === 'all' ? 'All' : v === 'cities' ? 'Cities' : 'Airports'}
                      </button>
                    ))}
                  </span>
                </fieldset>
                <PickList
                  label="Country"
                  options={countries.map(([c]) => c)}
                  value={f.countries}
                  name={(c) => countryName.get(c) || c}
                  optionName={(c) => countryName.get(c) || c}
                  onChange={(v) => setF({ ...f, countries: v })}
                />
                {nFilters > 0 && (
                  <button className="link" onClick={() => setF(NO_FILTERS)}>
                    Clear filters
                  </button>
                )}
              </aside>
            </>
          )}
        </span>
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
              {apSort.th('seats', 'Seats a day', 'num m-hide')}
            </tr>
          </thead>
          <tbody>
            {apSort.sorted.map((a) => {
              const to = `/${airline.slug}/airports/${a.iata}`;
              return (
                <tr key={a.iata} className={a.metro ? 'click-row metro-row' : 'click-row'} onClick={() => navigate(to)}>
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
                  <td className="num m-hide">{a.n}</td>
                  <td className="num m-hide">{a.seats.toLocaleString()}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AirportPage({ airline, db, update, code, routes, metro: m, served }: { airline: Airline; db: AirportDb; update: Update; code: string; routes: Route[]; metro?: Metro; served?: Map<string, Route[]> }) {
  const a = db.byCode.get(m ? m.airports[0] : code)!;
  const orig = (db.original || db).byCode.get(code)!;
  const here = useMemo(() => new Set(m ? m.airports : [code]), [m, code]);
  const partOf = m ? null : metroOf(code, db);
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
  const other = (r: Route) => (here.has(r.from) ? r.to : r.from);
  const sorted = [...routes].sort((x, y) => other(x).localeCompare(other(y)));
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
      <header className="ap-hero">
        <div className="airport-head">
          <h1>
            <span className="mono">{code}</span> {m ? m.city : a.city}
          </h1>
          {!m && (
            <button type="button" className="small" aria-expanded={renaming} onClick={() => setRenaming(!renaming)}>
              {renaming ? 'Done' : 'Rename'}
            </button>
          )}
        </div>
        <div className="ap-sub">
          {!m && <div>{a.name}</div>}
          <div>
            {m ? m.countryName : a.countryName}
            {partOf && (
              <>
                {', '}
                <AirportLink slug={airline.slug} code={partOf.code}>
                  {partOf.city} area ({partOf.code})
                </AirportLink>
              </>
            )}
          </div>
        </div>
      </header>
      {m && (
        <ul className="metro-aps">
          {m.airports.map((c) => {
            const x = db.byCode.get(c)!;
            const n = served!.get(c)?.length || 0;
            return (
              <li key={c} className={n ? '' : 'none'}>
                <AirportLink slug={airline.slug} code={c}>
                  <b className="mono">{c}</b>
                  <span className="ma-name">{x.name}</span>
                </AirportLink>
                <span className="ma-n">{n ? `${n} route${n === 1 ? '' : 's'}` : 'No routes'}</span>
              </li>
            );
          })}
        </ul>
      )}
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

      {routes.length > 0 && <AirportStats airline={airline} db={db} here={here} routes={routes} />}

      {routes.length > 0 && <Board airline={airline} db={db} code={code} metro={m} />}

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
function AirportStats({ airline, db, here, routes }: { airline: Airline; db: AirportDb; here: Set<string>; routes: Route[] }) {
  const st = useMemo(() => {
    const months = Array.from({ length: 12 }, () => ({ flights: 0, seats: 0 }));
    const types = new Set<string>();
    const countries = new Set<string>();
    for (const r of routes) {
      const to = here.has(r.from) ? r.to : r.from;
      const o = db.byCode.get(to);
      if (o) countries.add(o.country);
      // A route within a metro leaves it both ways.
      const legs = here.has(r.from) && here.has(r.to) ? 2 : 1;
      for (let m = 1; m <= 12; m++) {
        // Every route is a round trip: its flights each way leave here once.
        const on = [r.base, ...r.supplements.filter((s) => airline.seasons.find((x) => x.id === s.seasonId)?.months.includes(m))];
        for (const s of on) {
          months[m - 1].flights += legs * weeklyFlights(s);
          months[m - 1].seats += legs * weeklySeats(s, airline, r);
          for (const id of s.runs) if (id) types.add(id);
        }
      }
    }
    const avg = (k: 'flights' | 'seats') => months.reduce((n, x) => n + x[k], 0) / 12 / 7;
    const peakM = months.reduce((b, x, i) => (x.flights > months[b].flights ? i : b), 0);
    return { deps: avg('flights'), seats: avg('seats'), peak: months[peakM].flights / 7, peakSeason: airline.seasons.find((s) => s.months.includes(peakM + 1)), countries: countries.size, types: types.size };
  }, [airline, db, here, routes]);
  const round = (n: number) => Math.round(n).toLocaleString();
  const peak = Math.round(st.peak) > Math.round(st.deps) ? ` (${round(st.peak)} in ${st.peakSeason?.name || 'peak'})` : '';
  const rows: [string, string][] = [
    ['Departures a day', round(st.deps) + peak],
    ['Seats a day', round(st.seats)],
    ['Routes', String(routes.length)],
    ['Countries', String(st.countries)],
    ['Aircraft types', String(st.types)],
  ];
  return (
    <dl className="ap-stats">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
