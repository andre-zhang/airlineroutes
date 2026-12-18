import { Fragment, lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useSort, type SortState } from '../lib/useSort';
import { usePageMemory } from '../components/pageMemory';
import { AirportLink } from '../components/AirportLink';
const RouteTimetable = lazy(() => import('../components/RouteTimetable').then((m) => ({ default: m.RouteTimetable })));
import type { AirportDb } from '../lib/airports';
import type { Airline } from '../lib/types';
import { RouteMap, type MapRoute } from '../components/RouteMap';
import { useRowLimit } from '../components/useRowLimit';
import { useMobile } from '../components/useMobile';
import { EMPTY_FILTERS, FilterFields, filterCount, matchesFilters, SortField, type Filters } from '../components/RouteFilters';
import { linkHandler } from '../router';
import { aircraftById, aircraftLabel } from '../lib/aircraft';
import { formatDistance, formatDuration, blockMinutes } from '../lib/geo';
import { aircraftMix, routeStats, servicesFor, weeklyFlights, weeklySeats } from '../lib/schedule';

export function ViewMode({ airline, db }: { airline: Airline; db: AirportDb }) {
  // Back to this page restores the list as it was (filters, open route, sort, rows loaded, scroll).
  const mem = usePageMemory<{ f: Filters; selectedId: string | null; focus: string | null; sort: SortState; shown: number }>('view');
  const [f, setF] = useState<Filters>(mem.restored?.f ?? EMPTY_FILTERS);
  const [selectedId, setSelectedId] = useState<string | null>(mem.restored?.selectedId ?? null);
  const [focus, setFocus] = useState<string | null>(mem.restored?.focus ?? null);
  const mobile = useMobile();
  const [filtersOpen, setFiltersOpen] = useState(false);

  const enriched = useMemo(
    () =>
      airline.routes.map((route) => ({ route, stats: routeStats(route, db) })).filter((x) => x.stats) as {
        route: Airline['routes'][number];
        stats: NonNullable<ReturnType<typeof routeStats>>;
      }[],
    [airline.routes, db],
  );

  const shown = useMemo(
    () =>
      enriched
        .filter(({ route }) => matchesFilters(route, f, airline, db))
        .map(({ route, stats }) => ({ route, stats, services: servicesFor(route, airline.seasons, f.month) })),
    [enriched, f, airline, db],
  );
  const mapRoutes: MapRoute[] = useMemo(() => shown.map(({ route, services }) => ({ route, services })), [shown]);

  const listRows = useMemo(
    () =>
      shown
        .filter(({ route }) => !focus || route.from === focus || route.to === focus)
        .sort((a, b) => a.route.from.localeCompare(b.route.from) || a.route.to.localeCompare(b.route.to)),
    [shown, focus],
  );
  type Row = (typeof listRows)[number];
  const addedAt = useMemo(() => new Map(airline.routes.map((r, i) => [r.id, i])), [airline.routes]);
  const mixOf = (r: Row) => aircraftMix({ count: 0, per: 'day', runs: r.services.flatMap((s) => s.runs) });
  const vSort = useSort(listRows, {
    route: (r) => `${r.route.from}${r.route.to}`,
    added: (r) => addedAt.get(r.route.id) ?? 0,
    cities: (r) => `${db.byCode.get(r.route.from)?.city || ''} ${db.byCode.get(r.route.to)?.city || ''}`,
    distance: (r) => r.stats.km,
    block: (r) => blockMinutes(r.stats.km, aircraftById(mixOf(r)[0]?.id)?.cruiseKmh),
    weekly: (r) => r.services.reduce((n, s) => n + weeklyFlights(s), 0),
    aircraft: (r) => mixOf(r).map((m) => aircraftLabel(m.id)).join(', '),
    seats: (r) => r.services.reduce((n, s) => n + weeklySeats(s, airline, r.route), 0),
  }, mem.restored?.sort ?? null);
  const sortedRows = vSort.sorted;
  const selIndex = selectedId ? sortedRows.findIndex(({ route }) => route.id === selectedId) + 1 : 0;
  const rowLimit = useRowLimit(listRows.length, `${JSON.stringify(f)}|${focus}|${vSort.sort?.key}|${vSort.sort?.dir}`, selIndex, mem.restored?.shown);
  useEffect(() => mem.remember({ f, selectedId, focus, sort: vSort.sort, shown: rowLimit.shown }), [f, selectedId, focus, vSort.sort, rowLimit.shown]); // eslint-disable-line react-hooks/exhaustive-deps

  const fitKey = `${f.origins.join()}|${f.dests.join()}|${f.countries.join()}|${f.aircraft.join()}|${f.hauls.join()}|${f.minDist}|${f.maxDist}`;

  const nFilters = filterCount(f);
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
            Filters{nFilters ? <> <span className="count-badge">{nFilters}</span></> : null}
          </button>
          <span className="muted">
            {shown.length} routes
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
        {mobile && <SortField sort={vSort.sort ?? { key: 'route', dir: 1 }} onChange={vSort.setSort} />}
        <FilterFields f={f} onChange={setF} airline={airline} db={db} />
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
                <AirportLink slug={airline.slug} code={focus}>
                  <b className="mono">{focus}</b> {db.byCode.get(focus)?.city}
                </AirportLink>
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
              {sortedRows.slice(0, rowLimit.shown).map(({ route, stats, services }) => {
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
                        <AirportLink slug={airline.slug} code={route.from}>{a?.city || a?.name}</AirportLink> –{' '}
                        <AirportLink slug={airline.slug} code={route.to}>{b?.city || b?.name}</AirportLink>
                      </span>
                      <span className="muted num">{mix.map((m) => aircraftLabel(m.id)).join(', ') || '—'}</span>
                      <span className="muted small">
                        {formatDistance(stats.km, airline.units)}
                        <br />
                        {formatDuration(blockMinutes(stats.km, aircraftById(mix[0]?.id)?.cruiseKmh))}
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
                  {vSort.th('route', 'Route')}
                  {vSort.th('cities', 'Cities')}
                  {vSort.th('distance', 'Distance', 'num')}
                  {vSort.th('block', 'Block', 'num')}
                  {vSort.th('weekly', 'Flights/wk each way', 'num')}
                  {vSort.th('aircraft', 'Aircraft')}
                  {vSort.th('seats', 'Seats/wk each way', 'num')}
                </tr>
              </thead>
              <tbody>
                {sortedRows.slice(0, rowLimit.shown).map(({ route, stats, services }) => {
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
                          <AirportLink slug={airline.slug} code={route.from}>{a?.city || a?.name}</AirportLink> –{' '}
                          <AirportLink slug={airline.slug} code={route.to}>{b?.city || b?.name}</AirportLink>
                        </td>
                        <td className="num">{formatDistance(stats.km, airline.units)}</td>
                        <td className="num">{formatDuration(blockMinutes(stats.km, aircraftById(mix[0]?.id)?.cruiseKmh))}</td>
                        <td className="num">{services.reduce((n, s) => n + weeklyFlights(s), 0)}</td>
                        <td>{mix.map((m) => aircraftLabel(m.id)).join(', ') || <span className="muted">—</span>}</td>
                        <td className="num">{services.reduce((n, s) => n + weeklySeats(s, airline, route), 0).toLocaleString()}</td>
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

