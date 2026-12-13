import { Fragment, lazy, Suspense, useMemo, useState } from 'react';
const RouteTimetable = lazy(() => import('../components/RouteTimetable').then((m) => ({ default: m.RouteTimetable })));
import type { AirportDb } from '../lib/airports';
import type { Airline } from '../lib/types';
import { RouteMap, type MapRoute } from '../components/RouteMap';
import { useRowLimit } from '../components/useRowLimit';
import { useMobile } from '../components/useMobile';
import { linkHandler } from '../router';
import { aircraftById, aircraftLabel } from '../lib/aircraft';
import { convert, formatDistance, formatDuration, haul, HAUL_LABEL, type Haul, blockMinutes } from '../lib/geo';
import { aircraftMix, MONTHS, routeStats, servicesFor, weeklyFlights, weeklySeats } from '../lib/schedule';

const HAULS: Haul[] = ['short', 'medium', 'long', 'ultra'];

interface Filters {
  month: number;
  origins: string[];
  dests: string[];
  aircraft: string[];
  hauls: Haul[];
  minDist: string;
  maxDist: string;
}

const EMPTY: Filters = { month: 0, origins: [], dests: [], aircraft: [], hauls: [], minDist: '', maxDist: '' };

export function ViewMode({ airline, db }: { airline: Airline; db: AirportDb }) {
  const [f, setF] = useState<Filters>(EMPTY);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const mobile = useMobile();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF((x) => ({ ...x, [k]: v }));
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const enriched = useMemo(
    () =>
      airline.routes.map((route) => ({ route, stats: routeStats(route, db) })).filter((x) => x.stats) as {
        route: Airline['routes'][number];
        stats: NonNullable<ReturnType<typeof routeStats>>;
      }[],
    [airline.routes, db],
  );

  const airports = useMemo(() => [...new Set(airline.routes.flatMap((r) => [r.from, r.to]))].sort(), [airline.routes]);
  const countries = useMemo(
    () =>
      [...new Map(airports.map((c) => db.byCode.get(c)).filter((a) => !!a).map((a) => [a!.country, a!.countryName])).entries()].sort((a, b) =>
        a[1].localeCompare(b[1]),
      ),
    [airports, db],
  );
  const usedAircraft = useMemo(() => {
    const s = new Set<string>();
    for (const r of airline.routes) for (const sv of [r.base, ...r.supplements]) for (const id of sv.runs) if (id) s.add(id);
    return [...s].sort((a, b) => aircraftLabel(a).localeCompare(aircraftLabel(b)));
  }, [airline.routes]);

  const shown = useMemo(() => {
    const min = parseFloat(f.minDist);
    const max = parseFloat(f.maxDist);
    return enriched
      .map(({ route, stats }) => ({ route, stats, services: servicesFor(route, airline.seasons, f.month) }))
      .filter(({ route, stats, services }) => {
        // Routes are two-way, so match either direction.
        // Each pick is an airport code or a whole country (`country:CA`).
        const has = (list: string[], code: string) => !list.length || list.includes(code) || list.includes(`country:${db.byCode.get(code)?.country}`);
        const ok = (a: string, b: string) => has(f.origins, a) && has(f.dests, b);
        if (!ok(route.from, route.to) && !ok(route.to, route.from)) return false;
        if (f.hauls.length && !f.hauls.includes(haul(stats.km))) return false;
        const d = convert(stats.km, airline.units);
        if (Number.isFinite(min) && d < min) return false;
        if (Number.isFinite(max) && d > max) return false;
        if (f.aircraft.length && !services.some((s) => s.runs.some((id) => f.aircraft.includes(id)))) return false;
        return true;
      });
  }, [enriched, f, airline.seasons, airline.units, db]);

  const mapRoutes: MapRoute[] = useMemo(() => shown.map(({ route, services }) => ({ route, services })), [shown]);

  const summary = useMemo(() => {
    let flights = 0;
    let seats = 0;
    let longest: (typeof shown)[number] | null = null;
    const aps = new Set<string>();
    for (const x of shown) {
      for (const s of x.services) {
        flights += weeklyFlights(s) * 2; // both directions
        seats += weeklySeats(s) * 2;
      }
      aps.add(x.route.from);
      aps.add(x.route.to);
      if (!longest || x.stats.km > longest.stats.km) longest = x;
    }
    return { flights, seats, airports: aps.size, longest };
  }, [shown]);

  const listRows = useMemo(
    () =>
      shown
        .filter(({ route }) => !focus || route.from === focus || route.to === focus)
        .sort((a, b) => a.route.from.localeCompare(b.route.from) || a.route.to.localeCompare(b.route.to)),
    [shown, focus],
  );
  const selIndex = selectedId ? listRows.findIndex(({ route }) => route.id === selectedId) + 1 : 0;
  const rowLimit = useRowLimit(listRows.length, `${JSON.stringify(f)}|${focus}`, selIndex);

  const active = JSON.stringify(f) !== JSON.stringify(EMPTY);
  const fitKey = `${f.origins.join()}|${f.dests.join()}|${f.aircraft.join()}|${f.hauls.join()}|${f.minDist}|${f.maxDist}`;

  const nFilters = f.origins.length + f.dests.length + f.aircraft.length + f.hauls.length + (f.month ? 1 : 0) + (f.minDist || f.maxDist ? 1 : 0);
  const timetable = (route: Airline['routes'][number]) => (
    <Suspense fallback={null}>
      <RouteTimetable airline={airline} db={db} route={route} />
    </Suspense>
  );

  return (
    <div className="view-mode">
      {mobile && (
        <div className="m-toolbar">
          <button type="button" className={nFilters ? 'primary' : ''} onClick={() => setFiltersOpen(true)}>
            Filters{nFilters ? ` · ${nFilters}` : ''}
          </button>
          <span className="muted">
            {shown.length} routes · {summary.flights.toLocaleString()} flights/wk
          </span>
        </div>
      )}
      {mobile && filtersOpen && <div className="m-scrim" onClick={() => setFiltersOpen(false)} />}
      <aside className={`filters${mobile ? ' sheet' : ''}`} hidden={mobile && !filtersOpen} aria-label="Filters">
        {mobile && (
          <div className="sheet-head">
            <b>Filters</b>
            <button type="button" className="primary" onClick={() => setFiltersOpen(false)}>
              Done
            </button>
          </div>
        )}
        <label>
          Period
          <select value={f.month} onChange={(e) => set('month', Number(e.target.value))} aria-label="Period">
            <option value={0}>Year-round service only</option>
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m} (with seasonal)
              </option>
            ))}
          </select>
        </label>

        <AirportFilter label="From" options={airports} countries={countries} value={f.origins} db={db} onChange={(v) => set('origins', v)} />
        <AirportFilter label="To" options={airports} countries={countries} value={f.dests} db={db} onChange={(v) => set('dests', v)} />

        <fieldset>
          <legend>Aircraft</legend>
          {usedAircraft.length === 0 && <span className="muted">None assigned</span>}
          {usedAircraft.map((id) => (
            <label key={id} className="inline">
              <input type="checkbox" checked={f.aircraft.includes(id)} onChange={() => set('aircraft', toggle(f.aircraft, id))} /> {aircraftLabel(id)}
            </label>
          ))}
        </fieldset>

        <fieldset>
          <legend>Length</legend>
          {HAULS.map((h) => (
            <label key={h} className="inline">
              <input type="checkbox" checked={f.hauls.includes(h)} onChange={() => set('hauls', toggle(f.hauls, h))} /> {HAUL_LABEL[h]}
            </label>
          ))}
          <div className="range">
            <input type="number" min={0} placeholder="Min" value={f.minDist} onChange={(e) => set('minDist', e.target.value)} aria-label="Minimum distance" />
            <span>–</span>
            <input type="number" min={0} placeholder="Max" value={f.maxDist} onChange={(e) => set('maxDist', e.target.value)} aria-label="Maximum distance" />
            <span className="muted">{airline.units}</span>
          </div>
        </fieldset>

        {active && (
          <button className="link" onClick={() => setF(EMPTY)}>
            Clear filters
          </button>
        )}

        <dl className="summary">
          <div>
            <dt>Routes</dt>
            <dd>
              {shown.length}
              {shown.length !== enriched.length && <span className="muted"> of {enriched.length}</span>}
            </dd>
          </div>
          <div>
            <dt>Airports</dt>
            <dd>{summary.airports}</dd>
          </div>
          <div>
            <dt>Flights / week</dt>
            <dd>{summary.flights.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Seats / week</dt>
            <dd>{summary.seats.toLocaleString()}</dd>
          </div>
          {summary.longest && (
            <div>
              <dt>Longest</dt>
              <dd>
                {summary.longest.route.from}–{summary.longest.route.to} · {formatDistance(summary.longest.stats.km, airline.units)}
              </dd>
            </div>
          )}
        </dl>
      </aside>

      <div className="view-main">
        <RouteMap
          db={db}
          routes={mapRoutes}
          hubs={airline.hubs}
          color={airline.color}
          units={airline.units}
          selectedId={selectedId}
          highlightAirports={[...f.origins, ...f.dests]}
          onSelectRoute={(id) => {
            setSelectedId(id);
            requestAnimationFrame(() => document.getElementById(`vr-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
          }}
          focusAirport={focus}
          onAirportClick={(iata) => setFocus((x) => (x === iata ? null : iata))}
          onBackgroundClick={() => setFocus(null)}
          fitKey={fitKey}
          className="map-view"
        />
        <div className="view-list">
          {focus && (
            <p className="focus-line">
              <span className="chip">
                <b className="mono">{focus}</b> {db.byCode.get(focus)?.city}
                <button className="link" aria-label="Clear airport" onClick={() => setFocus(null)}>
                  ×
                </button>
              </span>
            </p>
          )}
          {shown.length === 0 ? (
            <p className="muted empty">{airline.routes.length ? 'No routes match.' : 'No routes yet.'}</p>
          ) : mobile ? (
            <ul className="m-routes">
              {listRows.slice(0, rowLimit.shown).map(({ route, stats, services }) => {
                const mix = aircraftMix({ count: 0, per: 'day', runs: services.flatMap((s) => s.runs) });
                const a = db.byCode.get(route.from);
                const b = db.byCode.get(route.to);
                const open = selectedId === route.id;
                return (
                  <li key={route.id} id={`vr-${route.id}`} className={open ? 'open' : ''}>
                    <div
                      role="button"
                      tabIndex={0}
                      className="m-route"
                      aria-expanded={open}
                      onClick={() => setSelectedId(open ? null : route.id)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
                        e.preventDefault();
                        setSelectedId(open ? null : route.id);
                      }}
                    >
                      {open ? (
                        // Once open, the codes lead to this route's editor.
                        <a
                          className="mono strong m-edit-link"
                          href={`/${airline.slug}?route=${route.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            linkHandler(`/${airline.slug}?route=${route.id}`)(e);
                          }}
                        >
                          {route.from} ⇄ {route.to} <span className="m-edit-hint">Edit</span>
                        </a>
                      ) : (
                        <span className="mono strong">
                          {route.from} ⇄ {route.to}
                        </span>
                      )}
                      <span className="num">{services.reduce((n, s) => n + weeklyFlights(s), 0)}/wk</span>
                      <span className="muted">
                        {a?.city || a?.name} – {b?.city || b?.name}
                      </span>
                      <span className="muted num">{mix.map((m) => aircraftLabel(m.id)).join(', ') || '—'}</span>
                      <span className="muted small">
                        {formatDistance(stats.km, airline.units)} · {formatDuration(blockMinutes(stats.km, aircraftById(mix[0]?.id)?.cruiseKmh))}
                      </span>
                    </div>
                    {open && timetable(route)}
                  </li>
                );
              })}
              {rowLimit.more && (
                <li ref={rowLimit.sentinel} className="more-rows muted">
                  {rowLimit.shown} of {listRows.length}
                </li>
              )}
            </ul>
          ) : (
            <table className="routes">
              <thead>
                <tr>
                  <th>Route</th>
                  <th>Cities</th>
                  <th className="num">Distance</th>
                  <th className="num">Block</th>
                  <th className="num">Flights/wk each way</th>
                  <th>Aircraft</th>
                  <th className="num">Seats/wk each way</th>
                </tr>
              </thead>
              <tbody>
                {listRows.slice(0, rowLimit.shown).map(({ route, stats, services }) => {
                    const mix = aircraftMix({ count: 0, per: 'day', runs: services.flatMap((s) => s.runs) });
                    const a = db.byCode.get(route.from);
                    const b = db.byCode.get(route.to);
                    return (
                      <Fragment key={route.id}>
                      <tr
                        id={`vr-${route.id}`}
                        className={selectedId === route.id ? 'open' : ''}
                        onClick={() => setSelectedId(selectedId === route.id ? null : route.id)}
                      >
                        <td className="mono strong">
                          {route.from} ⇄ {route.to}
                        </td>
                        <td className="cities">
                          {a?.city || a?.name} – {b?.city || b?.name}
                        </td>
                        <td className="num">{formatDistance(stats.km, airline.units)}</td>
                        <td className="num">{formatDuration(blockMinutes(stats.km, aircraftById(mix[0]?.id)?.cruiseKmh))}</td>
                        <td className="num">{services.reduce((n, s) => n + weeklyFlights(s), 0)}</td>
                        <td>{mix.map((m) => aircraftLabel(m.id)).join(', ') || <span className="muted">—</span>}</td>
                        <td className="num">{services.reduce((n, s) => n + weeklySeats(s), 0).toLocaleString()}</td>
                      </tr>
                      {selectedId === route.id && (
                        <tr className="tt-row">
                          <td colSpan={7}>
                            {timetable(route)}
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    );
                  })}
                {rowLimit.more && (
                  <tr ref={rowLimit.sentinel} className="more-rows">
                    <td colSpan={7} className="muted">
                      {rowLimit.shown} of {listRows.length}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

/** Airports and whole countries: a pick is an airport code or `country:XX`. */
function AirportFilter({
  label,
  options,
  countries,
  value,
  db,
  onChange,
}: {
  label: string;
  options: string[];
  countries: [string, string][];
  value: string[];
  db: AirportDb;
  onChange: (v: string[]) => void;
}) {
  const countryName = new Map(countries);
  const name = (v: string) => (v.startsWith('country:') ? countryName.get(v.slice(8)) || v.slice(8) : v);
  const left = (list: string[]) => list.filter((o) => !value.includes(o));
  const cs = left(countries.map(([c]) => `country:${c}`));
  const aps = left(options);
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="chips">
        {value.map((c) => (
          <span key={c} className="chip">
            <span className={c.startsWith('country:') ? '' : 'mono'}>{name(c)}</span>
            <button className="link" aria-label={`Remove ${label} ${name(c)}`} onClick={() => onChange(value.filter((x) => x !== c))}>
              ×
            </button>
          </span>
        ))}
      </div>
      <select
        value=""
        aria-label={`Add ${label.toLowerCase()}`}
        onChange={(e) => e.target.value && onChange([...value, e.target.value])}
        disabled={!cs.length && !aps.length}
      >
        <option value="">{value.length ? 'Add another…' : 'Any'}</option>
        {cs.length > 0 && (
          <optgroup label="Countries">
            {cs.map((c) => (
              <option key={c} value={c}>
                {name(c)}
              </option>
            ))}
          </optgroup>
        )}
        {aps.length > 0 && (
          <optgroup label="Airports">
            {aps.map((o) => {
              const a = db.byCode.get(o);
              return (
                <option key={o} value={o}>
                  {o} {a?.city || a?.name}
                </option>
              );
            })}
          </optgroup>
        )}
      </select>
    </fieldset>
  );
}
