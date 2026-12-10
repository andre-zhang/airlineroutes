import { Fragment, useMemo, useRef, useState } from 'react';
import type { AirportDb } from '../lib/airports';
import type { Airline, Per, Route } from '../lib/types';
import type { Update } from './AirlinePage';
import { RouteMap } from '../components/RouteMap';
import { AirportInput, type AirportInputHandle } from '../components/AirportInput';
import { AircraftSelect, FrequencyInput, ServiceEditor } from '../components/ServiceEditor';
import { aircraftLabel } from '../lib/aircraft';
import { formatDistance, formatDuration, blockMinutes } from '../lib/geo';
import {
  aircraftMix, formatMonths, formatService, makeService, newRoute, parseBulk, routeKey, routeStats, uid,
  weeklyFlights, weeklySeats, type ParsedLine, type RouteStats,
} from '../lib/schedule';
import { linkHandler } from '../router';
import { aircraftById } from '../lib/aircraft';

type SortKey = 'added' | 'route' | 'distance' | 'weekly';

export function RoutesTab({ airline, db, update }: { airline: Airline; db: AirportDb; update: Update }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'added', dir: -1 });
  const [showBulk, setShowBulk] = useState(false);
  const quickFrom = useRef<(iata: string) => void>(() => {});

  const stats = useMemo(() => {
    const m = new Map<string, RouteStats | null>();
    for (const r of airline.routes) m.set(r.id, routeStats(r, db));
    return m;
  }, [airline.routes, db]);

  // Refit the map when the set of airports served changes.
  const airportsKey = useMemo(() => [...new Set(airline.routes.flatMap((r) => [r.from, r.to]))].sort().join(), [airline.routes]);

  const existing = useMemo(() => new Map(airline.routes.map((r) => [routeKey(r.from, r.to), r.id])), [airline.routes]);

  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let list = airline.routes.map((r, i) => ({ r, i }));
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
  }, [airline.routes, filter, sort, stats, db]);

  const totals = useMemo(() => {
    let flights = 0;
    let seats = 0;
    const dests = new Set<string>();
    for (const r of airline.routes) {
      flights += weeklyFlights(r.base);
      seats += weeklySeats(r.base);
      dests.add(r.from);
      dests.add(r.to);
    }
    return { flights, seats, airports: dests.size };
  }, [airline.routes]);

  const setRoute = (id: string, fn: (r: Route) => Route) =>
    update((a) => ({ ...a, routes: a.routes.map((r) => (r.id === id ? fn(r) : r)) }));

  const addRoutes = (items: Route[]) => update((a) => ({ ...a, routes: [...a.routes, ...items] }));

  const deleteRoutes = (ids: Set<string>) => {
    update((a) => ({ ...a, routes: a.routes.filter((r) => !ids.has(r.id)) }));
    setChecked(new Set());
    if (selectedId && ids.has(selectedId)) setSelectedId(null);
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

  return (
    <div className="routes-page">
      <RouteMap
        db={db}
        routes={airline.routes.map((route) => ({ route, services: [route.base] }))}
        hubs={airline.hubs}
        color={airline.color}
        units={airline.units}
        selectedId={selectedId}
        onSelectRoute={(id) => {
          setSelectedId(id);
          requestAnimationFrame(() => document.getElementById(`route-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
        }}
        onAirportClick={(iata) => quickFrom.current(iata)}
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
        <QuickAdd airline={airline} db={db} existing={existing} onAdd={addRoutes} setFromRef={quickFrom} onDuplicate={setSelectedId} />
        <div className="toolbar">
          <button type="button" className="link" onClick={() => setShowBulk((v) => !v)}>
            {showBulk ? 'Hide bulk add' : 'Bulk add…'}
          </button>
        </div>
        {showBulk && <BulkAdd airline={airline} db={db} existing={existing} onAdd={addRoutes} />}
      </section>

      <section className="panel">
        <div className="table-head">
          <input className="filter" placeholder="Filter routes" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter routes" />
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
                {sortHeader('weekly', 'Service')}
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
                  <Fragment key={r.id}>
                    <tr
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
                        {r.from}–{r.to}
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
                          .join('; ')}
                      </td>
                      <td className="num muted">{i + 1}</td>
                    </tr>
                    {open && (
                      <tr className="editor-row">
                        <td colSpan={9}>
                          <RouteEditor
                            route={r}
                            airline={airline}
                            db={db}
                            stats={st || null}
                            existing={existing}
                            onChange={(fn) => setRoute(r.id, fn)}
                            onDelete={() => deleteRoutes(new Set([r.id]))}
                            onAddReturn={() => {
                              const back = newRoute(r.to, r.from, r.base);
                              back.supplements = r.supplements.map((s) => ({ ...s, id: uid(), runs: [...s.runs] }));
                              addRoutes([back]);
                            }}
                            onClose={() => setSelectedId(null)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function QuickAdd({
  airline,
  db,
  existing,
  onAdd,
  setFromRef,
  onDuplicate,
}: {
  airline: Airline;
  db: AirportDb;
  existing: Map<string, string>;
  onAdd: (r: Route[]) => void;
  setFromRef: React.MutableRefObject<(iata: string) => void>;
  onDuplicate: (id: string) => void;
}) {
  const [from, setFrom] = useState(airline.hubs[0] || '');
  const [to, setTo] = useState('');
  const [count, setCount] = useState(1);
  const [per, setPer] = useState<Per>('day');
  const [aircraft, setAircraft] = useState(airline.fleet[0] || '');
  const [withReturn, setWithReturn] = useState(true);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const fromRef = useRef<AirportInputHandle>(null);
  const toRef = useRef<AirportInputHandle>(null);

  setFromRef.current = (iata: string) => {
    setFrom(iata);
    toRef.current?.focus();
  };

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
    const service = makeService(count, per, ac);
    const items: Route[] = [];
    const skipped: string[] = [];
    const take = (f: string, t: string) => {
      if (existing.has(routeKey(f, t))) skipped.push(`${f}–${t}`);
      else items.push(newRoute(f, t, service));
    };
    take(from, toCode);
    if (withReturn) take(toCode, from);
    if (items.length) onAdd(items);
    else {
      const dup = existing.get(routeKey(from, toCode));
      if (dup) onDuplicate(dup);
    }
    setMsg(
      items.length
        ? { text: `Added ${items.map((r) => `${r.from}–${r.to}`).join(', ')}${skipped.length ? ` · ${skipped.join(', ')} already exists` : ''}` }
        : { text: `${skipped.join(', ')} already exists`, error: true },
    );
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
      <span className="arrow">→</span>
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
      <label className="inline">
        <input type="checkbox" checked={withReturn} onChange={(e) => setWithReturn(e.target.checked)} /> Return
      </label>
      <button className="primary" type="submit">
        Add
      </button>
      <span className={`qa-msg ${msg?.error ? 'error' : 'muted'}`} aria-live="polite">
        {msg?.text}
      </span>
    </form>
  );
}

function BulkAdd({ airline, db, existing, onAdd }: { airline: Airline; db: AirportDb; existing: Map<string, string>; onAdd: (r: Route[]) => void }) {
  const [text, setText] = useState('');
  const [withReturn, setWithReturn] = useState(true);
  const [result, setResult] = useState('');
  const parsed: ParsedLine[] = useMemo(
    () => parseBulk(text, db, { fleet: airline.fleet, defaultAircraft: airline.fleet[0] || '', defaultOrigin: airline.hubs[0] }),
    [text, db, airline.fleet, airline.hubs],
  );
  const good = parsed.filter((p) => !p.error);
  const bad = parsed.filter((p) => p.error);

  function commit() {
    const seen = new Set(existing.keys());
    const items: Route[] = [];
    let dupes = 0;
    for (const p of good) {
      const pairs: [string, string][] = [[p.from!.iata, p.to!.iata]];
      if (withReturn) pairs.push([p.to!.iata, p.from!.iata]);
      for (const [f, t] of pairs) {
        if (seen.has(routeKey(f, t))) {
          dupes++;
          continue;
        }
        seen.add(routeKey(f, t));
        items.push(newRoute(f, t, makeService(p.count, p.per, p.aircraft)));
      }
    }
    if (items.length) onAdd(items);
    setResult(`Added ${items.length} route${items.length === 1 ? '' : 's'}${dupes ? `, skipped ${dupes} existing` : ''}.`);
    // keep only lines that failed so they can be fixed
    setText(bad.map((b) => b.text).join('\n'));
  }

  return (
    <div className="bulk">
      <textarea
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setResult('');
        }}
        rows={8}
        spellCheck={false}
        aria-label="Bulk routes"
        placeholder={`One route per line:\nLHR JFK 3/d 77W\nLHR-CDG 10/w A320\nLondon Heathrow > Tokyo Haneda daily 789${airline.hubs[0] ? `\nDXB        (from ${airline.hubs[0]})` : ''}`}
      />
      <div className="bulk-side">
        {parsed.length > 0 && (
          <ul className="bulk-preview">
            {parsed.map((p) => (
              <li key={p.line} className={p.error ? 'error' : ''}>
                <span className="mono">{p.line}</span>{' '}
                {p.error ? (
                  p.error
                ) : (
                  <>
                    {p.from!.iata}–{p.to!.iata} {formatService(makeService(p.count, p.per))} {aircraftLabel(p.aircraft) || 'no aircraft'}
                    {existing.has(routeKey(p.from!.iata, p.to!.iata)) && <span className="muted"> (exists)</span>}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="bulk-actions">
          <label className="inline">
            <input type="checkbox" checked={withReturn} onChange={(e) => setWithReturn(e.target.checked)} /> Add returns
          </label>
          <button type="button" className="primary" disabled={!good.length} onClick={commit}>
            Add {good.length || ''} {good.length === 1 ? 'route' : 'routes'}
          </button>
          {result && <span className="muted">{result}</span>}
        </div>
      </div>
    </div>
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
  onAddReturn,
  onClose,
}: {
  route: Route;
  airline: Airline;
  db: AirportDb;
  stats: RouteStats | null;
  existing: Map<string, string>;
  onChange: (fn: (r: Route) => Route) => void;
  onDelete: () => void;
  onAddReturn: () => void;
  onClose: () => void;
}) {
  const [endpointError, setEndpointError] = useState('');
  const km = stats?.km;
  const hasReturn = existing.has(routeKey(route.to, route.from));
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
      <div className="re-top">
        <AirportInput key={`f-${route.from}`} db={db} value={route.from} onChange={(c) => setEndpoint('from', c)} aria-label="Route origin" />
        <span className="arrow">→</span>
        <AirportInput key={`t-${route.to}`} db={db} value={route.to} onChange={(c) => setEndpoint('to', c)} aria-label="Route destination" />
        {endpointError && <span className="error">{endpointError}</span>}
        <span className="spacer" />
        {!hasReturn && (
          <button type="button" onClick={onAddReturn}>
            Add return {route.to}–{route.from}
          </button>
        )}
        <button type="button" className="danger" onClick={onDelete}>
          Delete route
        </button>
        <button type="button" className="link" onClick={onClose}>
          Close
        </button>
      </div>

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
            <dt>Weekly (base)</dt>
            <dd>
              {weeklyFlights(route.base)} flights · {weeklySeats(route.base).toLocaleString()} seats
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

      <h4>Year-round service</h4>
      <ServiceEditor service={route.base} fleet={airline.fleet} km={km} onChange={(base) => onChange((r) => ({ ...r, base }))} />

      <h4>Seasonal supplements</h4>
      {route.supplements.map((s) => {
        const season = airline.seasons.find((x) => x.id === s.seasonId);
        return (
          <div key={s.id} className="supplement">
            <div className="sup-head">
              <select
                aria-label="Season"
                value={s.seasonId}
                onChange={(e) => onChange((r) => ({ ...r, supplements: r.supplements.map((x) => (x.id === s.id ? { ...x, seasonId: e.target.value } : x)) }))}
              >
                {!season && <option value={s.seasonId}>(deleted season)</option>}
                {airline.seasons.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
              <span className="muted">{season ? formatMonths(season.months) : ''}</span>
              <span className="spacer" />
              <button
                type="button"
                className="link danger"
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
          + Seasonal service
        </button>
      ) : (
        <p className="muted">
          No seasons defined.{' '}
          <a href={`/${airline.slug}/seasons`} onClick={linkHandler(`/${airline.slug}/seasons`)}>
            Add one
          </a>
        </p>
      )}
    </div>
  );
}
