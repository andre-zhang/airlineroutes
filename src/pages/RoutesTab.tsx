import { useMobile } from '../components/useMobile';
import { AirportLink } from '../components/AirportLink';
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AirportDb } from '../lib/airports';
import type { Airline, CabinKind, Per, Route } from '../lib/types';
import type { Update } from './AirlinePage';
import { RouteMap } from '../components/RouteMap';
import { EMPTY_FILTERS, FilterFields, filterCount, matchesFilters, type Filters } from '../components/RouteFilters';
import { CABIN_LABEL } from '../lib/cabins';
import { sortRows } from '../lib/useSort';
import { planCopy } from '../lib/copyRoutes';
import { useRowLimit } from '../components/useRowLimit';
import { usePageMemory } from '../components/pageMemory';
import { AirportInput, type AirportInputHandle } from '../components/AirportInput';
import { AircraftSelect, FrequencyInput, ServiceEditor } from '../components/ServiceEditor';
import { aircraftById, aircraftLabel } from '../lib/aircraft';
import { formatDistance, formatDuration, blockMinutes } from '../lib/geo';
import {
  aircraftMix, formatMonths, formatService, makeService, newRoute, routeKey, routeStats, uid,
  weeklyFlights, weeklySeats, type RouteStats,
} from '../lib/schedule';
import { linkHandler } from '../router';
import type { Season, Units } from '../lib/types';

// The schedule is only needed once a route is opened, so its code loads then.
const RouteTimetable = lazy(() => import('../components/RouteTimetable').then((m) => ({ default: m.RouteTimetable })));

const statsCache = new WeakMap<Route, RouteStats | null>();
function cachedStats(r: Route, db: AirportDb): RouteStats | null {
  if (!statsCache.has(r)) statsCache.set(r, routeStats(r, db));
  return statsCache.get(r)!;
}

type SortKey = 'added' | 'route' | 'cities' | 'distance' | 'block' | 'weekly' | 'aircraft' | 'seasonal';

const PANEL_KEY = 'airlineroutes:panelWidth';
const MIN_PANEL = 320;

function usePanelWidth() {
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(PANEL_KEY));
    return saved >= MIN_PANEL ? saved : 440;
  });
  const clamp = (w: number) => Math.round(Math.max(MIN_PANEL, Math.min(w, window.innerWidth - 360)));
  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    let last = startW;
    const move = (ev: PointerEvent) => {
      last = clamp(startW + (startX - ev.clientX));
      setWidth(last);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing');
      localStorage.setItem(PANEL_KEY, String(last));
    };
    document.body.classList.add('resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const nudge = (delta: number) =>
    setWidth((w) => {
      const n = clamp(w + delta);
      localStorage.setItem(PANEL_KEY, String(n));
      return n;
    });
  return { width: clamp(width), startDrag, nudge };
}

export function RoutesTab({ airline, db, update }: { airline: Airline; db: AirportDb; update: Update }) {
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    // Opened from a flight page with ?route=<id>.
    const id = new URLSearchParams(location.search).get('route');
    return id && airline.routes.some((r) => r.id === id) ? id : null;
  });
  // Back to this page restores the list as it was (filters, sort, rows loaded, scroll).
  const mem = usePageMemory<{ filter: string; f: Filters; sort: { key: SortKey; dir: 1 | -1 }; focus: string | null; shown: number }>('routes');
  const [focus, setFocus] = useState<string | null>(mem.restored?.focus ?? null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState(mem.restored?.filter ?? '');
  const [f, setF] = useState<Filters>(mem.restored?.f ?? EMPTY_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const nFilters = filterCount(f);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>(mem.restored?.sort ?? { key: 'added', dir: -1 });
  const panel = usePanelWidth();
  const mobile = useMobile();
  const [adding, setAdding] = useState(false);
  // Copy routes: tick routes, pick a new origin, create copies.
  const [copying, setCopying] = useState(false);
  const [copySheet, setCopySheet] = useState(false); // phones: the preview sheet is open
  const copyingRef = useRef(false);
  copyingRef.current = copying;
  // Keep the open route in the address, so Back from a page it links to reopens it.
  useEffect(() => {
    const want = location.pathname + (selectedId ? `?route=${selectedId}` : '');
    if (location.pathname + location.search !== want) history.replaceState(history.state, '', want);
  }, [selectedId]);

  const stats = useMemo(() => {
    const m = new Map<string, RouteStats | null>();
    for (const r of airline.routes) m.set(r.id, cachedStats(r, db));
    return m;
  }, [airline.routes, db]);

  // Refit the map when the set of airports served changes.
  const airportsKey = useMemo(() => [...new Set(airline.routes.flatMap((r) => [r.from, r.to]))].sort().join(), [airline.routes]);

  const existing = useMemo(() => new Map(airline.routes.map((r) => [routeKey(r.from, r.to), r.id])), [airline.routes]);
  const selected = airline.routes.find((r) => r.id === selectedId) || null;
  const checkedIds = useMemo(() => new Set([...checked].filter((id) => airline.routes.some((r) => r.id === id))), [checked, airline.routes]);

  const sortedRows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let list = airline.routes.map((r, i) => ({ r, i }));
    if (focus) list = list.filter(({ r }) => r.from === focus || r.to === focus);
    if (nFilters) list = list.filter(({ r }) => matchesFilters(r, f, airline, db));
    if (q) {
      list = list.filter(({ r }) => {
        const a = db.byCode.get(r.from);
        const b = db.byCode.get(r.to);
        const hay = `${r.from} ${r.to} ${a?.city} ${b?.city} ${a?.name} ${b?.name} ${a?.countryName} ${b?.countryName} ${[...new Set([...r.base.runs, ...r.supplements.flatMap((s) => s.runs)])].map(aircraftLabel).join(' ')}`.toLowerCase();
        return q.split(/\s+/).every((t) => hay.includes(t));
      });
    }
    const val = ({ r, i }: { r: Route; i: number }): number | string => {
      switch (sort.key) {
        case 'added': return i;
        case 'route': return `${r.from}${r.to}`;
        case 'cities': return `${db.byCode.get(r.from)?.city || ''} ${db.byCode.get(r.to)?.city || ''}`;
        case 'distance': return stats.get(r.id)?.km ?? 0;
        case 'block': return stats.get(r.id)?.minutes ?? 0;
        case 'weekly': return weeklyFlights(r.base);
        case 'aircraft': return aircraftMix(r.base).map((m) => aircraftLabel(m.id)).join(', ');
        case 'seasonal': return r.supplements.reduce((n, s) => n + weeklyFlights(s), 0) || '';
      }
    };
    return sortRows(list, val, sort.dir);
  }, [airline, filter, f, nFilters, focus, sort, stats, db]);

  // Editing a route doesn't move it: the order is set when you sort, filter or
  // focus, and kept through edits. New routes go to the top; "Sort again" re-sorts.
  const orderKey = `${filter}|${JSON.stringify(f)}|${focus}|${sort.key}|${sort.dir}`;
  const [resort, setResort] = useState(0);
  const frozen = useRef<{ key: string; ids: string[] } | null>(null);
  const rows = useMemo(() => {
    const key = `${orderKey}|${resort}`;
    const ids = sortedRows.map(({ r }) => r.id);
    if (!frozen.current || frozen.current.key !== key) {
      frozen.current = { key, ids };
      return sortedRows;
    }
    const byId = new Map(sortedRows.map((x) => [x.r.id, x]));
    const kept = frozen.current.ids.filter((id) => byId.has(id));
    const keptSet = new Set(kept);
    const order = [...ids.filter((id) => !keptSet.has(id)), ...kept];
    frozen.current = { key, ids: order };
    return order.map((id) => byId.get(id)!);
  }, [sortedRows, orderKey, resort]);
  const outOfOrder = rows.some((x, k) => x !== sortedRows[k]);

  const selIndex = selectedId ? rows.findIndex(({ r }) => r.id === selectedId) + 1 : 0;
  const rowLimit = useRowLimit(rows.length, `${filter}|${JSON.stringify(f)}|${focus}|${sort.key}|${sort.dir}`, selIndex, mem.restored?.shown);
  useEffect(() => mem.remember({ filter, f, sort, focus, shown: rowLimit.shown }), [filter, f, sort, focus, rowLimit.shown]); // eslint-disable-line react-hooks/exhaustive-deps


  const totals = useMemo(() => {
    let flights = 0;
    let seats = 0;
    const dests = new Set<string>();
    for (const r of airline.routes) {
      flights += weeklyFlights(r.base) * 2; // both directions
      seats += weeklySeats(r.base, airline, r) * 2;
      dests.add(r.from);
      dests.add(r.to);
    }
    return { flights, seats, airports: dests.size };
  }, [airline.routes]);

  const setRoute = (id: string, fn: (r: Route) => Route) =>
    update((a) => ({ ...a, routes: a.routes.map((r) => (r.id === id ? fn(r) : r)) }));

  const deleteRoutes = (ids: Set<string>) => {
    update((a) => ({ ...a, routes: a.routes.filter((r) => !ids.has(r.id)) }));
    setChecked(new Set());
    if (selectedId && ids.has(selectedId)) setSelectedId(null);
  };

  // While copying, tapping a row ticks it instead of opening the editor.
  const selectToggle = useCallback((id: string, open: boolean) => (copyingRef.current ? toggleCheckRef.current(id) : select(open ? null : id)), []); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleCheck = useCallback(
    (id: string) =>
      setChecked((s) => {
        const n = new Set(s);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
      }),
    [],
  );
  const toggleCheckRef = useRef(toggleCheck);
  toggleCheckRef.current = toggleCheck;
  const startCopy = () => {
    setSelectedId(null);
    setAdding(false);
    setCopySheet(false);
    setCopying(true);
  };
  const endCopy = () => {
    setCopying(false);
    setCopySheet(false);
  };
  const copySources = useMemo(() => (copying ? airline.routes.filter((r) => checkedIds.has(r.id)) : []), [copying, airline.routes, checkedIds]);
  const mapRoutes = useMemo(() => airline.routes.map((route) => ({ route, services: [route.base] })), [airline.routes]);

  const select = (id: string | null) => {
    setChecked(new Set());
    setSelectedId(id);
    if (id) requestAnimationFrame(() => document.getElementById(`route-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  };

  const sortHeader = (key: SortKey, label: string, cls = '') => (
    <th
      className={`sortable ${cls}`}
      aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
      onClick={() => setSort((s) => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : key === 'added' ? -1 : 1 }))}
    >
      {label}
      <span className="sort-ind" aria-hidden>{sort.key === key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}</span>
    </th>
  );

  const allChecked = rows.length > 0 && rows.every(({ r }) => checked.has(r.id));

  let panelBody: React.ReactNode;
  if (copying) {
    panelBody = (
      <CopyPanel
        airline={airline}
        db={db}
        sources={copySources}
        onUntick={toggleCheck}
        onOpen={(id) => {
          endCopy();
          select(id);
        }}
        onCancel={endCopy}
        onBack={mobile ? () => setCopySheet(false) : undefined}
        onCreate={(made, origin) => {
          update((a) => ({ ...a, routes: [...a.routes, ...made] }));
          endCopy();
          // Show the new routes, ticked, so they can be adjusted together.
          setFilter('');
          setFocus(origin);
          setChecked(new Set(made.map((r) => r.id)));
        }}
      />
    );
  } else if (checkedIds.size > 0) {
    panelBody = <BatchPanel airline={airline} ids={checkedIds} update={update} onDelete={() => deleteRoutes(checkedIds)} onClear={() => setChecked(new Set())} onCopy={startCopy} />;
  } else if (selected) {
    panelBody = (
      <EditRoutePanel
        key={selected.id}
        route={selected}
        airline={airline}
        db={db}
        stats={stats.get(selected.id) || null}
        existing={existing}
        onChange={(fn) => setRoute(selected.id, fn)}
        onDelete={() => deleteRoutes(new Set([selected.id]))}
        onClose={() => setSelectedId(null)}
      />
    );
  } else {
    panelBody = (
      <NewRoutePanel
        airline={airline}
        db={db}
        existing={existing}
        onAdd={(r) => update((a) => ({ ...a, routes: [...a.routes, r] }))}
        onOpen={select}
        onClose={mobile ? () => setAdding(false) : undefined}
      />
    );
  }
  // Phones: the editor is a sheet over the page, opened by tapping a route or "+ Route".
  const sheet = mobile && (copying ? copySheet : checkedIds.size > 0 || !!selected || adding);
  // Closing the sheet returns the list to where it was when the sheet opened.
  const sheetY = useRef<number | null>(null);
  useEffect(() => {
    if (sheet) sheetY.current ??= window.scrollY;
    else if (sheetY.current !== null) {
      const y = sheetY.current;
      sheetY.current = null;
      if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
    }
  }, [sheet]);

  return (
    <div className={`routes-page${sheet ? ' sheet-open' : ''}`} style={mobile ? undefined : { gridTemplateColumns: `minmax(0, 1fr) ${panel.width}px` }}>
      <div className="routes-main">
        <RouteMap
          db={db}
          routes={mapRoutes}
          hubs={airline.hubs}
          color={airline.color}
          units={airline.units}
          selectedId={selectedId}
          focusAirport={focus}
          onSelectRoute={select}
          onAirportClick={(iata) => setFocus((f) => (f === iata ? null : iata))}
          onBackgroundClick={() => setFocus(null)}
          fitKey={airportsKey}
          className="map-edit"
        />

        <section className="panel">
          <div className="table-head">
            <input className="filter" placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter routes" />
            <span className="filters-anchor">
              <button type="button" className={nFilters ? 'primary' : ''} aria-expanded={filtersOpen} onClick={() => setFiltersOpen((o) => !o)}>
                Filters{nFilters ? <> <span className="count-badge">{nFilters}</span></> : null}
              </button>
              {filtersOpen && (
                <>
                  <div className="m-scrim pop-scrim" onClick={() => setFiltersOpen(false)} />
                  <aside className={`filters ${mobile ? 'sheet' : 'pop'}`} aria-label="Filters">
                    <div className="sheet-head">
                      <b>Filters</b>
                      <button type="button" className="primary" onClick={() => setFiltersOpen(false)}>
                        Done
                      </button>
                    </div>
                    <FilterFields f={f} onChange={setF} airline={airline} db={db} />
                  </aside>
                </>
              )}
            </span>
            <button type="button" className={copying ? 'primary' : ''} aria-pressed={copying} onClick={() => (copying ? endCopy() : startCopy())}>
              Copy routes
            </button>
            {outOfOrder && (
              <button type="button" onClick={() => setResort((n) => n + 1)}>
                Sort again
              </button>
            )}
            {focus && (
              <span className="chip">
                <AirportLink slug={airline.slug} code={focus}>
                  <b className="mono">{focus}</b> {db.byCode.get(focus)?.city}
                </AirportLink>
                <button className="link" aria-label="Clear airport" onClick={() => setFocus(null)}>
                  ×
                </button>
              </span>
            )}
            <span className="stat-chips">
              <span><b>{airline.routes.length}</b> routes</span>
              <span><b>{totals.airports}</b> airports</span>
              <span><b>{totals.flights.toLocaleString()}</b> flights/wk</span>
              <span><b>{totals.seats.toLocaleString()}</b> seats/wk</span>
            </span>
          </div>
          {rows.length === 0 ? (
            <p className="muted empty">No routes.</p>
          ) : (
            <table className="routes">
              <thead>
                <tr>
                  <th className="check">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={allChecked}
                      onChange={() => setChecked(allChecked ? new Set() : new Set(rows.map(({ r }) => r.id)))}
                    />
                  </th>
                  {sortHeader('route', 'Route')}
                  {sortHeader('cities', 'Cities', 'm-hide')}
                  {sortHeader('distance', 'Distance', 'num m-hide')}
                  {sortHeader('block', 'Block', 'num m-hide')}
                  {sortHeader('weekly', 'Each way')}
                  {sortHeader('aircraft', 'Aircraft')}
                  {sortHeader('seasonal', 'Seasonal', 'm-hide')}
                  {sortHeader('added', '#', 'num m-hide')}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, rowLimit.shown).map(({ r, i }) => (
                  <RouteRow
                    key={r.id}
                    r={r}
                    i={i}
                    st={stats.get(r.id) || null}
                    open={selectedId === r.id && checkedIds.size === 0}
                    checked={checked.has(r.id)}
                    db={db}
                    slug={airline.slug}
                    units={airline.units}
                    seasons={airline.seasons}
                    onSelect={selectToggle}
                    onCheck={toggleCheck}
                  />
                ))}
                {rowLimit.more && (
                  <tr ref={rowLimit.sentinel} className="more-rows">
                    <td colSpan={9} className="muted">
                      {rowLimit.shown} of {rows.length}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </section>
      </div>

      {mobile && !sheet && copying && (
        <div className="copy-bar">
          <span>{checkedIds.size ? `${checkedIds.size} ticked` : 'Tick routes to copy'}</span>
          <button type="button" onClick={endCopy}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={!checkedIds.size} onClick={() => setCopySheet(true)}>
            Next
          </button>
        </div>
      )}
      {mobile && !sheet && !copying && (
        <button type="button" className="primary fab" onClick={() => setAdding(true)}>
          + Route
        </button>
      )}
      {(!mobile || sheet) && (
      <aside className={`editor-panel${mobile ? ' sheet' : ''}`} aria-label="Route editor">
        {!mobile && <div
          className="resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize editor"
          tabIndex={0}
          onPointerDown={panel.startDrag}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') panel.nudge(20);
            if (e.key === 'ArrowRight') panel.nudge(-20);
          }}
        />}
        {panelBody}
      </aside>
      )}
    </div>
  );
}

// ---- Shared route form ---------------------------------------------------

function RouteForm({
  route,
  airline,
  db,
  stats,
  onChange,
  onEndpoint,
  endpointError,
  fromRef,
  toRef,
  onToPicked,
  locked,
}: {
  locked?: boolean;
  route: Route;
  airline: Airline;
  db: AirportDb;
  stats: RouteStats | null;
  onChange: (fn: (r: Route) => Route) => void;
  onEndpoint: (which: 'from' | 'to', code: string) => void;
  endpointError?: React.ReactNode;
  fromRef?: React.RefObject<AirportInputHandle | null>;
  toRef?: React.RefObject<AirportInputHandle | null>;
  onToPicked?: (via: 'enter' | 'tab' | 'click') => void;
}) {
  const km = stats?.km;
  const mixIds = [...new Set([...route.base.runs, ...route.supplements.flatMap((s) => s.runs)].filter(Boolean))];
  // Types on this route with no premium-heavy layout fly their regular one.
  const noPremium = mixIds.filter((id) => !airline.cabins?.[id]?.premium);
  const fallbackAircraft = aircraftMix(route.base)[0]?.id || airline.fleet[0] || '';

  const [changing, setChanging] = useState(false);
  const ep = (c: string) => {
    const a = db.byCode.get(c);
    return (
      <AirportLink slug={airline.slug} code={c} className="re-ap">
        <span className="mono">{c}</span> <span className="re-city">{a?.city || a?.name}</span>
      </AirportLink>
    );
  };

  return (
    <div className="route-form">
      {locked && !changing ? (
        <div className="re-endpoints re-links">
          {ep(route.from)}
          <span className="arrow">⇄</span>
          {ep(route.to)}
          <button type="button" className="link small re-change" onClick={() => setChanging(true)}>
            Change
          </button>
        </div>
      ) : (
        <div className="re-endpoints">
          <AirportInput
          ref={fromRef}
          db={db}
          value={route.from}
          onChange={(c) => onEndpoint('from', c)}
          exclude={route.to}
          placeholder="From"
          aria-label="From"
          onPicked={(_, via) => via !== 'tab' && toRef?.current?.focus()}
        />
        <span className="arrow">⇄</span>
        <AirportInput
          ref={toRef}
          db={db}
          value={route.to}
          onChange={(c) => onEndpoint('to', c)}
          exclude={route.from}
          placeholder="To"
          aria-label="To"
          onPicked={(_, via) => onToPicked?.(via)}
        />
        </div>
      )}
      {endpointError && <p className="error">{endpointError}</p>}

      {stats && (
        <dl className="facts">
          <div>
            <dt>Distance</dt>
            <dd>{formatDistance(stats.km, airline.units)}</dd>
          </div>
          <div>
            <dt>Block time</dt>
            <dd>
              {mixIds.length
                ? mixIds.map((id) => (
                    <span key={id} className="bt">
                      {formatDuration(blockMinutes(stats.km, aircraftById(id)?.cruiseKmh))} <span className="muted">{aircraftLabel(id)}</span>
                    </span>
                  ))
                : formatDuration(stats.minutes)}
            </dd>
          </div>
          <div>
            <dt>Weekly each way</dt>
            <dd>
              {weeklyFlights(route.base)} flights
              <br />
              {weeklySeats(route.base, airline, route).toLocaleString()} seats
            </dd>
          </div>
          {stats.outOfRange.length > 0 && (
            <div className="warn-text">
              <dt>Out of range</dt>
              <dd>{stats.outOfRange.map((a) => a.model).join(', ')}</dd>
            </div>
          )}
        </dl>
      )}

      {airline.fleet.length === 0 && (
        <p className="error">
          <a href={`/${airline.slug}/fleet`} onClick={linkHandler(`/${airline.slug}/fleet`)}>
            Add aircraft to the fleet
          </a>
        </p>
      )}

      <h4 className="bar">Cabin</h4>
      <div className="field-row">
        <span className="seg" role="group" aria-label="Cabin">
          {(['regular', 'premium'] as CabinKind[]).map((k) => (
            <button
              key={k}
              type="button"
              className={(route.cabin || 'regular') === k ? 'on' : ''}
              aria-pressed={(route.cabin || 'regular') === k}
              onClick={() => onChange((r) => ({ ...r, cabin: k === 'premium' ? 'premium' : undefined }))}
            >
              {CABIN_LABEL[k]}
            </button>
          ))}
        </span>
      </div>
      {route.cabin === 'premium' && noPremium.length > 0 && <p className="muted small">No premium layout: {noPremium.map(aircraftLabel).join(', ')}</p>}

      <h4 className="bar">Year-round</h4>
      <ServiceEditor service={route.base} fleet={airline.fleet} km={km} onChange={(base) => onChange((r) => ({ ...r, base }))} />

      <h4 className="bar">Seasonal</h4>
      {route.supplements.map((s) => {
        const season = airline.seasons.find((x) => x.id === s.seasonId);
        return (
          <div key={s.id} className="supplement">
            <div className="sup-head">
              <span className="field-label">Season</span>
              <select
                aria-label="Season"
                value={s.seasonId}
                onChange={(e) => onChange((r) => ({ ...r, supplements: r.supplements.map((x) => (x.id === s.id ? { ...x, seasonId: e.target.value } : x)) }))}
              >
                {!season && <option value={s.seasonId}>(deleted season)</option>}
                {airline.seasons.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} ({formatMonths(x.months)})
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="link danger"
                aria-label={`Remove ${season?.name || 'season'} flights`}
                onClick={() => onChange((r) => ({ ...r, supplements: r.supplements.filter((x) => x.id !== s.id) }))}
              >
                Remove
              </button>
            </div>
            <ServiceEditor
              service={s}
              fleet={airline.fleet}
              km={km}
              onChange={(ns) => onChange((r) => ({ ...r, supplements: r.supplements.map((x) => (x.id === s.id ? ns : x)) }))}
            />
          </div>
        );
      })}
      {airline.seasons.length ? (
        <button
          type="button"
          className="add-seasonal"
          onClick={() =>
            onChange((r) => ({
              ...r,
              supplements: [
                ...r.supplements,
                {
                  id: uid(),
                  seasonId: (airline.seasons.find((x) => !r.supplements.some((s) => s.seasonId === x.id)) || airline.seasons[0]).id,
                  ...makeService(1, r.base.per, fallbackAircraft),
                },
              ],
            }))
          }
        >
          + Seasonal flights
        </button>
      ) : (
        <a href={`/${airline.slug}/seasons`} onClick={linkHandler(`/${airline.slug}/seasons`)}>
          Add a season
        </a>
      )}
    </div>
  );
}

// ---- New route -----------------------------------------------------------

function NewRoutePanel({
  airline,
  db,
  existing,
  onAdd,
  onOpen,
  onClose,
}: {
  airline: Airline;
  db: AirportDb;
  existing: Map<string, string>;
  onAdd: (r: Route) => void;
  onOpen: (id: string) => void;
  onClose?: () => void;
}) {
  const originKey = `airlineroutes:lastOrigin:${airline.slug}`;
  const [draft, setDraft] = useState<Route>(() => {
    // Last origin used in this browser, else the origin of the newest route, else the main hub.
    const last = localStorage.getItem(originKey);
    const newest = airline.routes[airline.routes.length - 1];
    const from = last && db.byCode.has(last) ? last : newest?.from || airline.hubs[0] || '';
    return newRoute(from, '', makeService(1, 'day', airline.fleet[0] || ''));
  });
  const [msg, setMsg] = useState('');
  const fromRef = useRef<AirportInputHandle>(null);
  const toRef = useRef<AirportInputHandle>(null);
  const addRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (draft.from) localStorage.setItem(originKey, draft.from);
  }, [draft.from, originKey]);

  // Keep aircraft valid when the fleet changes (e.g. first aircraft added).
  useEffect(() => {
    const ok = (id: string) => !!id && airline.fleet.includes(id);
    if (draft.base.runs.every(ok) || !airline.fleet.length) return;
    const fill = airline.fleet[0];
    setDraft((d) => ({ ...d, base: { ...d.base, runs: d.base.runs.map((id) => (ok(id) ? id : fill)) } }));
  }, [airline.fleet]); // eslint-disable-line react-hooks/exhaustive-deps

  const stats = draft.from && draft.to ? routeStats(draft, db) : null;
  const dupId = draft.from && draft.to ? existing.get(routeKey(draft.from, draft.to)) : undefined;

  const add = () => {
    if (!draft.from) return fromRef.current?.focus();
    if (!draft.to) return toRef.current?.focus();
    if (dupId) return;
    onAdd({ ...draft, id: uid(), supplements: draft.supplements.map((s) => ({ ...s, id: uid() })) });
    setMsg(`Added ${draft.from}–${draft.to}`);
    // Keep origin and schedule for the next route.
    setDraft((d) => ({ ...d, to: '' }));
    toRef.current?.clear();
    toRef.current?.focus();
  };

  return (
    <form
      className="route-editor new-route"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
    >
      <div className="panel-title">
        New route
        {onClose && (
          <button type="button" className="title-btn" onClick={onClose} aria-label="Close editor">
            ×
          </button>
        )}
      </div>
      <RouteForm
        route={draft}
        airline={airline}
        db={db}
        stats={stats}
        onChange={(fn) => setDraft(fn)}
        onEndpoint={(which, code) => {
          setMsg('');
          setDraft((d) => ({ ...d, [which]: code }));
        }}
        endpointError={
          dupId ? (
            <>
              {draft.from}–{draft.to} exists.{' '}
              <button type="button" className="link" onClick={() => onOpen(dupId)}>
                Open
              </button>
            </>
          ) : undefined
        }
        fromRef={fromRef}
        toRef={toRef}
        onToPicked={(via) => via === 'enter' && requestAnimationFrame(() => addRef.current?.focus())}
      />
      <div className="re-footer">
        <button ref={addRef} type="submit" className="primary" disabled={!draft.from || !draft.to || !!dupId}>
          Add route
        </button>
        <span className="muted" aria-live="polite">
          {msg}
        </span>
      </div>
    </form>
  );
}

// ---- Edit route ----------------------------------------------------------

function EditRoutePanel({
  route,
  airline,
  db,
  stats,
  existing,
  onChange,
  onDelete,
  onClose,
}: {
  route: Route;
  airline: Airline;
  db: AirportDb;
  stats: RouteStats | null;
  existing: Map<string, string>;
  onChange: (fn: (r: Route) => Route) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [endpointError, setEndpointError] = useState('');

  const setEndpoint = (which: 'from' | 'to', code: string) => {
    if (!code) return;
    const next = { from: route.from, to: route.to, [which]: code };
    if (next.from === next.to) return setEndpointError('Same airport');
    if (existing.has(routeKey(next.from, next.to)) && routeKey(next.from, next.to) !== routeKey(route.from, route.to))
      return setEndpointError(`${next.from}–${next.to} exists`);
    setEndpointError('');
    onChange((r) => ({ ...r, ...next }));
  };

  const mobile = useMobile();
  return (
    <div className="route-editor">
      <div className="panel-title">
        <span className="mono">
          {route.from} ⇄ {route.to}
        </span>
        <button type="button" className="title-btn" onClick={onClose} aria-label="Close editor">
          {mobile ? '×' : '+ New route'}
        </button>
      </div>
      <RouteForm
        key={`${route.from}-${route.to}`}
        route={route}
        airline={airline}
        db={db}
        stats={stats}
        onChange={onChange}
        onEndpoint={setEndpoint}
        endpointError={endpointError}
        locked
      />
      <h4 className="bar">Schedule</h4>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <RouteTimetable airline={airline} db={db} route={route} onChange={onChange} />
      </Suspense>
      <div className="re-footer">
        <button type="button" className="danger" onClick={onDelete}>
          Delete route
        </button>
      </div>
    </div>
  );
}

// ---- Batch ---------------------------------------------------------------

function BatchPanel({ airline, ids, update, onDelete, onClear, onCopy }: { airline: Airline; ids: Set<string>; update: Update; onDelete: () => void; onClear: () => void; onCopy: () => void }) {
  const [ac, setAc] = useState(airline.fleet[0] || '');
  const [count, setCount] = useState(1);
  const [per, setPer] = useState<Per>('day');
  const apply = (fn: (r: Route) => Route) => update((a) => ({ ...a, routes: a.routes.map((r) => (ids.has(r.id) ? fn(r) : r)) }));
  return (
    <div className="route-editor batch">
      <div className="panel-title">
        <span>{ids.size} selected</span>
        <button type="button" className="title-btn" onClick={onClear}>
          Clear
        </button>
      </div>
      <h4 className="bar">Aircraft</h4>
      <div className="field-row">
        <AircraftSelect fleet={airline.fleet} value={ac} onChange={setAc} aria-label="Batch aircraft" emptyLabel="(none)" />
        <button type="button" onClick={() => apply((r) => ({ ...r, base: { ...r.base, runs: r.base.runs.map(() => ac) } }))}>
          Set aircraft
        </button>
      </div>
      <h4 className="bar">Flights</h4>
      <div className="field-row">
        <FrequencyInput
          count={count}
          per={per}
          onChange={(c, p) => {
            setCount(c);
            setPer(p);
          }}
        />
        <button
          type="button"
          onClick={() =>
            apply((r) => {
              const fill = aircraftMix(r.base)[0]?.id || '';
              const runs = Array.from({ length: count }, (_, i) => r.base.runs[i] ?? fill);
              return { ...r, base: { count, per, runs } };
            })
          }
        >
          Set frequency
        </button>
      </div>
      <h4 className="bar">Cabin</h4>
      <div className="field-row">
        <button type="button" onClick={() => apply((r) => ({ ...r, cabin: undefined }))}>
          Set regular
        </button>
        <button type="button" onClick={() => apply((r) => ({ ...r, cabin: 'premium' }))}>
          Set premium heavy
        </button>
      </div>
      <h4 className="bar">Copy</h4>
      <div className="field-row">
        <button type="button" onClick={onCopy}>
          Copy to another origin…
        </button>
      </div>
      <div className="re-footer">
        <button type="button" className="danger" onClick={onDelete}>
          Delete {ids.size} {ids.size === 1 ? 'route' : 'routes'}
        </button>
      </div>
    </div>
  );
}

// ---- Copy routes -----------------------------------------------------------

function CopyPanel({
  airline,
  db,
  sources,
  onUntick,
  onOpen,
  onCancel,
  onBack,
  onCreate,
}: {
  airline: Airline;
  db: AirportDb;
  sources: Route[];
  onUntick: (id: string) => void;
  onOpen: (id: string) => void;
  onCancel: () => void;
  onBack?: () => void;
  onCreate: (routes: Route[], origin: string) => void;
}) {
  const [origin, setOrigin] = useState('');
  const items = useMemo(() => (origin ? planCopy(airline, db, sources, origin) : []), [airline, db, sources, origin]);
  const ok = items.filter((x) => x.status === 'ok');
  const far = ok.filter((x) => x.outOfRange.length).length;
  const why = { same: 'Same airport', exists: 'Already flown', repeat: 'Same destination twice' } as const;

  return (
    <div className="route-editor copy-routes">
      <div className="panel-title">
        <span>Copy routes</span>
        <button type="button" className="title-btn" onClick={onBack || onCancel} aria-label={onBack ? 'Back to the table' : 'Cancel copying'}>
          {onBack ? '‹' : '×'}
        </button>
      </div>
      <div className="field-row copy-origin">
        <AirportInput db={db} value={origin} onChange={setOrigin} placeholder="New origin" aria-label="New origin" />
      </div>
      {sources.length === 0 ? (
        <p className="muted">Tick routes</p>
      ) : !origin ? (
        <p className="muted">
          {sources.length} ticked
        </p>
      ) : (
        <table className="copy-list">
          <tbody>
            {items.map((x) => {
              const mix = aircraftMix(x.route.base);
              return (
                <tr key={x.source.id} className={x.status === 'ok' ? (x.outOfRange.length ? 'far' : '') : 'skip'}>
                  <td className="mono strong">
                    {x.route.from} ⇄ {x.route.to}
                    <div className="muted small">from {x.source.from} ⇄ {x.source.to}</div>
                  </td>
                  <td>
                    {formatService(x.route.base)} <span className="muted">{mix.map((m) => aircraftLabel(m.id)).join(', ') || '—'}</span>
                    {x.route.supplements.length > 0 && <span className="muted"> +{x.route.supplements.length} seasonal</span>}
                    <div className="small">
                      {x.status !== 'ok' ? (
                        <span className="muted">
                          {why[x.status]}
                          {x.existingId && (
                            <>
                              {' '}
                              <button type="button" className="link" onClick={() => onOpen(x.existingId!)}>
                                Open
                              </button>
                            </>
                          )}
                        </span>
                      ) : x.outOfRange.length ? (
                        <span className="warn-text">
                          ⚠ {x.outOfRange.map((t) => `${aircraftLabel(t.id)} (range ${formatDistance(t.rangeKm, airline.units)})`).join(', ')} can't fly{' '}
                          {formatDistance(x.km, airline.units)}
                        </span>
                      ) : (
                        <span className="muted">{formatDistance(x.km, airline.units)}</span>
                      )}
                    </div>
                  </td>
                  <td className="num">
                    <button type="button" className="link" aria-label={`Leave out ${x.source.from}-${x.source.to}`} onClick={() => onUntick(x.source.id)}>
                      ×
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="re-footer">
        <button type="button" className="primary" disabled={!ok.length} onClick={() => onCreate(ok.map((x) => x.route), origin)}>
          Create {ok.length} {ok.length === 1 ? 'route' : 'routes'}
        </button>
        {far > 0 && <span className="warn-text">{far} out of range</span>}
        {onBack && (
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

const RouteRow = memo(function RouteRow({
  r,
  i,
  st,
  open,
  checked,
  db,
  slug,
  units,
  seasons,
  onSelect,
  onCheck,
}: {
  slug: string;
  r: Route;
  i: number;
  st: RouteStats | null;
  open: boolean;
  checked: boolean;
  db: AirportDb;
  units: Units;
  seasons: Season[];
  onSelect: (id: string, open: boolean) => void;
  onCheck: (id: string) => void;
}) {
  const a = db.byCode.get(r.from);
  const b = db.byCode.get(r.to);
  const mix = aircraftMix(r.base);
  return (
    <tr id={`route-${r.id}`} className={`route-row${open ? ' open' : ''}${checked ? ' checked' : ''}`} onClick={() => onSelect(r.id, open)}>
      <td className="check" onClick={(e) => e.stopPropagation()}>
        <input type="checkbox" aria-label={`Select ${r.from}-${r.to}`} checked={checked} onChange={() => onCheck(r.id)} />
      </td>
      <td className="mono strong">
        {r.from} ⇄ {r.to}
      </td>
      <td className="cities m-hide">
        <AirportLink slug={slug} code={r.from}>{a?.city || a?.name || '?'}</AirportLink> –{' '}
        <AirportLink slug={slug} code={r.to}>{b?.city || b?.name || '?'}</AirportLink>
      </td>
      <td className="num m-hide">{st ? formatDistance(st.km, units) : '–'}</td>
      <td className="num m-hide">{st ? formatDuration(st.minutes) : '–'}</td>
      <td>{formatService(r.base)}</td>
      <td>
        {mix.length ? mix.map((m) => `${aircraftLabel(m.id)}${mix.length > 1 ? ` ×${m.n}` : ''}`).join(', ') : <span className="warn-text">unassigned</span>}
        {r.cabin === 'premium' && <span className="tag premium">Premium</span>}
        {r.base.runs.some((x) => !x) && mix.length > 0 && <span className="warn-text"> +unassigned</span>}
        {st && st.outOfRange.length > 0 && <span className="warn-text" title={`Out of range: ${st.outOfRange.map((x) => x.model).join(', ')}`}> ⚠ range</span>}
      </td>
      <td className="muted m-hide">
        {r.supplements
          .map((s) => {
            const season = seasons.find((x) => x.id === s.seasonId);
            return `+${formatService(s)} ${season?.name || '?'}`;
          })
          .join('; ') || '—'}
      </td>
      <td className="num muted m-hide">{i + 1}</td>
    </tr>
  );
});
