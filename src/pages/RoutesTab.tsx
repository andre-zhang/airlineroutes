import { useEffect, useMemo, useRef, useState } from 'react';
import type { AirportDb } from '../lib/airports';
import type { Airline, Per, Route } from '../lib/types';
import type { Update } from './AirlinePage';
import { RouteMap } from '../components/RouteMap';
import { AirportInput, type AirportInputHandle } from '../components/AirportInput';
import { AircraftSelect, FrequencyInput, ServiceEditor } from '../components/ServiceEditor';
import { aircraftLabel } from '../lib/aircraft';
import { formatDistance, formatDuration, blockMinutes } from '../lib/geo';
import {
  aircraftMix, formatMonths, formatService, makeService, newRoute, routeKey, routeStats, uid,
  weeklyFlights, weeklySeats, type RouteStats,
} from '../lib/schedule';
import { linkHandler } from '../router';
import { aircraftById } from '../lib/aircraft';

type SortKey = 'added' | 'route' | 'distance' | 'weekly';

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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'added', dir: -1 });
  const panel = usePanelWidth();

  const stats = useMemo(() => {
    const m = new Map<string, RouteStats | null>();
    for (const r of airline.routes) m.set(r.id, routeStats(r, db));
    return m;
  }, [airline.routes, db]);

  // Refit the map when the set of airports served changes.
  const airportsKey = useMemo(() => [...new Set(airline.routes.flatMap((r) => [r.from, r.to]))].sort().join(), [airline.routes]);

  const existing = useMemo(() => new Map(airline.routes.map((r) => [routeKey(r.from, r.to), r.id])), [airline.routes]);
  const selected = airline.routes.find((r) => r.id === selectedId) || null;

  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let list = airline.routes.map((r, i) => ({ r, i }));
    if (focus) list = list.filter(({ r }) => r.from === focus || r.to === focus);
    if (q) {
      list = list.filter(({ r }) => {
        const a = db.byCode.get(r.from);
        const b = db.byCode.get(r.to);
        const hay = `${r.from} ${r.to} ${a?.city} ${b?.city} ${a?.name} ${b?.name} ${[...new Set([...r.base.runs, ...r.supplements.flatMap((s) => s.runs)])].map(aircraftLabel).join(' ')}`.toLowerCase();
        return q.split(/\s+/).every((t) => hay.includes(t));
      });
    }
    const val = ({ r, i }: { r: Route; i: number }): number | string => {
      switch (sort.key) {
        case 'added': return i;
        case 'route': return `${r.from}${r.to}`;
        case 'distance': return stats.get(r.id)?.km ?? 0;
        case 'weekly': return weeklyFlights(r.base);
      }
    };
    return list.sort((x, y) => {
      const a = val(x);
      const b = val(y);
      return (a < b ? -1 : a > b ? 1 : 0) * sort.dir;
    });
  }, [airline.routes, filter, focus, sort, stats, db]);

  const totals = useMemo(() => {
    let flights = 0;
    let seats = 0;
    const dests = new Set<string>();
    for (const r of airline.routes) {
      flights += weeklyFlights(r.base) * 2; // both directions
      seats += weeklySeats(r.base) * 2;
      dests.add(r.from);
      dests.add(r.to);
    }
    return { flights, seats, airports: dests.size };
  }, [airline.routes]);

  const setRoute = (id: string, fn: (r: Route) => Route) =>
    update((a) => ({ ...a, routes: a.routes.map((r) => (r.id === id ? fn(r) : r)) }));

  const addRoute = (route: Route) => {
    update((a) => ({ ...a, routes: [...a.routes, route] }));
    setSelectedId(route.id);
  };

  const deleteRoutes = (ids: Set<string>) => {
    update((a) => ({ ...a, routes: a.routes.filter((r) => !ids.has(r.id)) }));
    setChecked(new Set());
    if (selectedId && ids.has(selectedId)) setSelectedId(null);
  };

  const select = (id: string | null) => {
    setSelectedId(id);
    if (id) requestAnimationFrame(() => document.getElementById(`route-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  };

  const sortHeader = (key: SortKey, label: string, cls = '') => (
    <th
      className={`sortable ${cls}`}
      onClick={() => setSort((s) => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : key === 'added' ? -1 : 1 }))}
    >
      {label}
      {sort.key === key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
    </th>
  );

  const allChecked = rows.length > 0 && rows.every(({ r }) => checked.has(r.id));
  const fleetEmpty = airline.fleet.length === 0;
  const focusAirport = focus ? db.byCode.get(focus) : undefined;

  return (
    <div className="routes-page" style={{ gridTemplateColumns: selected ? `minmax(0, 1fr) ${panel.width}px` : 'minmax(0, 1fr)' }}>
      <div className="routes-main">
        <RouteMap
          db={db}
          routes={airline.routes.map((route) => ({ route, services: [route.base] }))}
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
          {fleetEmpty && (
            <p className="notice">
              No aircraft in the fleet yet.{' '}
              <a href={`/${airline.slug}/fleet`} onClick={linkHandler(`/${airline.slug}/fleet`)}>
                Add aircraft
              </a>{' '}
              to assign them to routes.
            </p>
          )}
          <QuickAdd airline={airline} db={db} existing={existing} onAdd={addRoute} onDuplicate={select} />
        </section>

        <section className="panel">
          <div className="table-head">
            <input className="filter" placeholder="Filter routes" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter routes" />
            {focus && (
              <span className="chip">
                Routes from <b className="mono">{focus}</b> {focusAirport?.city}
                <button className="link" aria-label="Clear airport" onClick={() => setFocus(null)}>
                  ×
                </button>
              </span>
            )}
            <span className="muted">
              {airline.routes.length} routes · {totals.airports} airports · {totals.flights.toLocaleString()} flights/wk ·{' '}
              {totals.seats.toLocaleString()} seats/wk
            </span>
            {checked.size > 0 && <BatchBar airline={airline} ids={checked} update={update} onDelete={() => deleteRoutes(checked)} onClear={() => setChecked(new Set())} />}
          </div>
          {airline.routes.length === 0 ? (
            <p className="muted empty">No routes yet.</p>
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
                  <th>Cities</th>
                  {sortHeader('distance', 'Distance', 'num')}
                  <th className="num">Block</th>
                  {sortHeader('weekly', 'Each way')}
                  <th>Aircraft</th>
                  <th>Seasonal</th>
                  {sortHeader('added', 'Added', 'num')}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ r, i }) => {
                  const st = stats.get(r.id);
                  const open = selectedId === r.id;
                  const a = db.byCode.get(r.from);
                  const b = db.byCode.get(r.to);
                  const mix = aircraftMix(r.base);
                  return (
                    <tr
                      key={r.id}
                      id={`route-${r.id}`}
                      className={`route-row${open ? ' open' : ''}${checked.has(r.id) ? ' checked' : ''}`}
                      onClick={() => setSelectedId(open ? null : r.id)}
                    >
                      <td className="check" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${r.from}-${r.to}`}
                          checked={checked.has(r.id)}
                          onChange={() =>
                            setChecked((s) => {
                              const n = new Set(s);
                              if (n.has(r.id)) n.delete(r.id);
                              else n.add(r.id);
                              return n;
                            })
                          }
                        />
                      </td>
                      <td className="mono strong">
                        {r.from} ⇄ {r.to}
                      </td>
                      <td className="cities">
                        {a?.city || a?.name || '?'} – {b?.city || b?.name || '?'}
                      </td>
                      <td className="num">{st ? formatDistance(st.km, airline.units) : '–'}</td>
                      <td className="num">{st ? formatDuration(st.minutes) : '–'}</td>
                      <td>{formatService(r.base)}</td>
                      <td>
                        {mix.length ? mix.map((m) => `${aircraftLabel(m.id)}${mix.length > 1 ? ` ×${m.n}` : ''}`).join(', ') : <span className="warn-text">unassigned</span>}
                        {r.base.runs.some((x) => !x) && mix.length > 0 && <span className="warn-text"> +unassigned</span>}
                        {st && st.outOfRange.length > 0 && <span className="warn-text" title={`Out of range: ${st.outOfRange.map((x) => x.model).join(', ')}`}> ⚠ range</span>}
                      </td>
                      <td className="muted">
                        {r.supplements
                          .map((s) => {
                            const season = airline.seasons.find((x) => x.id === s.seasonId);
                            return `+${formatService(s)} ${season?.name || '?'}`;
                          })
                          .join('; ') || '—'}
                      </td>
                      <td className="num muted">{i + 1}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {focus && rows.length === 0 && <p className="muted empty">No routes from {focus}.</p>}
        </section>
      </div>

      {selected && (
        <aside className="editor-panel" aria-label="Route editor">
          <div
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
          />
          <RouteEditor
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
        </aside>
      )}
    </div>
  );
}

function QuickAdd({
  airline,
  db,
  existing,
  onAdd,
  onDuplicate,
}: {
  airline: Airline;
  db: AirportDb;
  existing: Map<string, string>;
  onAdd: (r: Route) => void;
  onDuplicate: (id: string) => void;
}) {
  const originKey = `airlineroutes:lastOrigin:${airline.slug}`;
  const [from, setFrom] = useState(() => {
    // Last origin used in this browser, else the origin of the newest route, else the main hub.
    const last = localStorage.getItem(originKey);
    if (last && db.byCode.has(last)) return last;
    const newest = airline.routes[airline.routes.length - 1];
    return newest?.from || airline.hubs[0] || '';
  });
  // Remember the origin for next time.
  useEffect(() => {
    if (from) localStorage.setItem(originKey, from);
  }, [from, originKey]);
  const [to, setTo] = useState('');
  const [count, setCount] = useState(1);
  const [per, setPer] = useState<Per>('day');
  const [aircraft, setAircraft] = useState(airline.fleet[0] || '');
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const fromRef = useRef<AirportInputHandle>(null);
  const toRef = useRef<AirportInputHandle>(null);

  // Keep aircraft valid if the fleet changes.
  const ac = airline.fleet.includes(aircraft) ? aircraft : airline.fleet[0] || '';
  const km = (() => {
    const a = db.byCode.get(from);
    const b = db.byCode.get(to);
    if (!a || !b) return undefined;
    return routeStats(newRoute(from, to, makeService(1, 'day')), db)?.km;
  })();

  function add(toCode = to) {
    if (!from) {
      setMsg({ text: 'Pick an origin', error: true });
      fromRef.current?.focus();
      return;
    }
    if (!toCode) {
      setMsg({ text: 'Pick a destination', error: true });
      toRef.current?.focus();
      return;
    }
    if (from === toCode) {
      setMsg({ text: 'Origin and destination are the same', error: true });
      return;
    }
    const dup = existing.get(routeKey(from, toCode));
    if (dup) {
      onDuplicate(dup);
      setMsg({ text: `${from}–${toCode} already exists`, error: true });
    } else {
      onAdd(newRoute(from, toCode, makeService(count, per, ac)));
      setMsg({ text: `Added ${from}–${toCode}` });
    }
    setTo('');
    toRef.current?.clear();
    toRef.current?.focus();
  }

  const onKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      add();
    }
  };

  return (
    <form
      className="quick-add"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
    >
      <AirportInput
        ref={fromRef}
        db={db}
        value={from}
        onChange={setFrom}
        exclude={to}
        placeholder="From"
        aria-label="From"
        onPicked={(_, via) => via !== 'tab' && toRef.current?.focus()}
        onSubmit={() => toRef.current?.focus()}
      />
      <span className="arrow">⇄</span>
      <AirportInput
        ref={toRef}
        db={db}
        value={to}
        onChange={setTo}
        exclude={from}
        placeholder="To — city, airport or code"
        aria-label="To"
        onPicked={(iata, via) => via === 'enter' && add(iata)}
        onSubmit={() => add()}
      />
      <FrequencyInput
        count={count}
        per={per}
        onChange={(c, p) => {
          setCount(c);
          setPer(p);
        }}
        onKeyDown={onKey}
      />
      <AircraftSelect fleet={airline.fleet} value={ac} onChange={setAircraft} km={km} aria-label="Aircraft" emptyLabel="No aircraft" onKeyDown={onKey} />
      <button className="primary" type="submit">
        Add
      </button>
      <span className={`qa-msg ${msg?.error ? 'error' : 'muted'}`} aria-live="polite">
        {msg?.text}
      </span>
    </form>
  );
}

function BatchBar({ airline, ids, update, onDelete, onClear }: { airline: Airline; ids: Set<string>; update: Update; onDelete: () => void; onClear: () => void }) {
  const [ac, setAc] = useState(airline.fleet[0] || '');
  const [count, setCount] = useState(1);
  const [per, setPer] = useState<Per>('day');
  const apply = (fn: (r: Route) => Route) => update((a) => ({ ...a, routes: a.routes.map((r) => (ids.has(r.id) ? fn(r) : r)) }));
  return (
    <span className="batch">
      <b>{ids.size} selected</b>
      <AircraftSelect fleet={airline.fleet} value={ac} onChange={setAc} aria-label="Batch aircraft" emptyLabel="(none)" />
      <button type="button" onClick={() => apply((r) => ({ ...r, base: { ...r.base, runs: r.base.runs.map(() => ac) } }))}>
        Set aircraft
      </button>
      <FrequencyInput count={count} per={per} onChange={(c, p) => { setCount(c); setPer(p); }} />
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
      <button type="button" className="danger" onClick={onDelete}>
        Delete
      </button>
      <button type="button" className="link" onClick={onClear}>
        Clear
      </button>
    </span>
  );
}

function RouteEditor({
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
  const km = stats?.km;
  const mixIds = [...new Set([...route.base.runs, ...route.supplements.flatMap((s) => s.runs)].filter(Boolean))];

  const setEndpoint = (which: 'from' | 'to', code: string) => {
    if (!code) return;
    const next = { from: route.from, to: route.to, [which]: code };
    if (next.from === next.to) return setEndpointError('Origin and destination are the same');
    if (existing.has(routeKey(next.from, next.to)) && routeKey(next.from, next.to) !== routeKey(route.from, route.to))
      return setEndpointError(`${next.from}–${next.to} already exists`);
    setEndpointError('');
    onChange((r) => ({ ...r, ...next }));
  };

  return (
    <div className="route-editor" onKeyDown={(e) => e.key === 'Escape' && (e.target as HTMLElement).tagName !== 'INPUT' && onClose()}>
      <div className="re-head">
        <h3 className="mono">
          {route.from} ⇄ {route.to}
        </h3>
        <button type="button" className="link" onClick={onClose} aria-label="Close editor">
          Close
        </button>
      </div>
      <div className="re-endpoints">
        <AirportInput key={`f-${route.from}`} db={db} value={route.from} onChange={(c) => setEndpoint('from', c)} aria-label="Route origin" />
        <span className="arrow">⇄</span>
        <AirportInput key={`t-${route.to}`} db={db} value={route.to} onChange={(c) => setEndpoint('to', c)} aria-label="Route destination" />
      </div>
      {endpointError && <p className="error">{endpointError}</p>}

      {stats && (
        <dl className="facts">
          <div>
            <dt>Distance</dt>
            <dd>
              {formatDistance(stats.km, airline.units)}
              {airline.units !== 'km' && <span className="muted"> · {formatDistance(stats.km, 'km')}</span>}
            </dd>
          </div>
          <div>
            <dt>Est. block time</dt>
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
            <dt>Weekly, year-round</dt>
            <dd>
              {weeklyFlights(route.base)} flights · {weeklySeats(route.base).toLocaleString()} seats, each way
            </dd>
          </div>
          {stats.outOfRange.length > 0 && (
            <div className="warn-text">
              <dt>Range</dt>
              <dd>
                {stats.outOfRange.map((a) => `${a.model} (${a.rangeKm.toLocaleString()} km)`).join(', ')} can't fly this nonstop
              </dd>
            </div>
          )}
        </dl>
      )}

      <h4>Year-round flights</h4>
      <ServiceEditor service={route.base} fleet={airline.fleet} km={km} onChange={(base) => onChange((r) => ({ ...r, base }))} />

      <h4>Seasonal extra flights</h4>
      <p className="muted hint">Added on top of the year-round flights during a season.</p>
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
                  ...makeService(1, r.base.per, aircraftMix(r.base)[0]?.id || airline.fleet[0] || ''),
                },
              ],
            }))
          }
        >
          + Add seasonal flights
        </button>
      ) : (
        <p className="muted">
          No seasons defined.{' '}
          <a href={`/${airline.slug}/seasons`} onClick={linkHandler(`/${airline.slug}/seasons`)}>
            Add one
          </a>
        </p>
      )}
      {airline.seasons.length > 0 && (
        <p className="muted hint after">
          <a href={`/${airline.slug}/seasons`} onClick={linkHandler(`/${airline.slug}/seasons`)}>
            Edit seasons
          </a>
        </p>
      )}

      <div className="re-footer">
        <button type="button" className="danger" onClick={onDelete}>
          Delete route
        </button>
      </div>
    </div>
  );
}
